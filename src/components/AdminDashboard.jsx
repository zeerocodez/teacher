import React, { useState, useEffect, useMemo } from 'react';
import { 
  ShieldCheck, 
  UserCheck, 
  UserX, 
  Star, 
  Video, 
  CheckCircle2, 
  Clock, 
  BarChart2, 
  DollarSign, 
  Wallet, 
  RefreshCw, 
  AlertTriangle, 
  AlertOctagon, 
  Building, 
  Package, 
  Shield, 
  Settings, 
  Trash2, 
  Edit, 
  FileText, 
  PlusCircle, 
  Check, 
  Users, 
  Search, 
  Clipboard,
  XCircle,
  HelpCircle,
  Eye,
  Key,
  Calendar,
  Lock,
  Download,
  Percent,
  ExternalLink,
  MessageSquare,
  Filter,
  Award,
  Sparkles,
  Phone,
  Mail,
  ArrowRight,
  Sliders,
  Save,
  Edit3,
  Send
} from 'lucide-react';
import { getTeacherAvatar, handleAvatarError, resolveIntroVideoUrl } from '../utils/avatar';
import ScrollSliderRow from './ScrollSliderRow';
import { expireSessionIfRejected } from '../utils/sessionExpiry';
import { getDashboardTab, saveDashboardTab } from '../utils/continuity';
import { getTeacherGrade } from '../utils/teacherGrade';
import { getApplicationProgress, isYouTubeVideoUrl } from '../utils/teacherApplication';
import { buildAdminVettingSections } from '../utils/adminVetting';
import { levelLabel } from '../utils/gradeLevels';
import { curriculumLabel } from '../utils/curricula';
import { computeVettingPrechecks } from '../utils/vettingPrechecks';
import { TeacherGradeBadge, GradeCriteriaList } from './TeacherGradeBadge';
import ReconciliationPanel from './ReconciliationPanel';
import AdminMentorship from './AdminMentorship';
import TeacherVideoPlayer from './TeacherVideoPlayer';
import { normaliseSocialLinks, SOCIAL_NETWORKS, socialLinkHref } from '../utils/socialLinks';
import { buildWhatsAppLink } from '../utils/whatsappLink';
import { MAX_BIO_CHARS, bioLength, isBioWithinMax, bioTooLongMessage } from '../utils/bioRule';

// Announcement composer prefill — the Teacher Share Kit launch message.
// {firstName} and {pageUrl} are substituted per recipient on the server
// (server/lib/announcements.js); the admin can edit everything before
// sending. Copy is final as written: no earnings figures, no invented
// statistics.
const ANNOUNCEMENT_PREFILL_SUBJECT = 'Your EduVistar page is live — share it and get booked';
const ANNOUNCEMENT_PREFILL_BODY = `Hello {firstName},

Your EduVistar page is now your personal shopfront — and it is live.

Your page: {pageUrl}

Find it in your dashboard under Profile → "Your public page", where you can:
• Copy your unique link (or pick a cleaner username right there — your old link keeps working)
• Download your share card — your photo, subjects and link in one image, made for WhatsApp and Instagram
• Share in one tap to WhatsApp, Facebook or X

Post your link and card wherever parents are. Parents who open your page book you directly, and every completed lesson pays into your wallet.

The teachers who share their pages will be the teachers who get booked.

— The EduVista Africa team`;
const ANNOUNCEMENT_PREFILL_NOTIFICATION = 'Your public page is live — copy your link and download your share card under Profile → Your public page, and share them to get booked.';
const ANNOUNCEMENT_AUDIENCE_LABELS = {
  approved_teachers: 'Approved teachers',
  all_teachers: 'All teachers',
  parents: 'Parents'
};

// One figure card in the Admin Money View. `value` is minor units (or a
// plain count when `isCount`); null renders "—" — and when the figure's
// source collection is in `unavailableSources` the card says why, in the
// same amber "temporarily unavailable" language as the neighbouring
// Financials cards, instead of presenting an unknown as a zero.
function MoneyFigureCard({ label, value, fmt, isCount = false, unavailable = false, note, accent = false }) {
  return (
    <div className="bg-white border border-concept-deep/10 rounded-3xl p-5 shadow-sm">
      <span className="font-mono text-[9px] uppercase tracking-wider text-concept-ink/50 block">{label}</span>
      <span className={`font-heading font-bold text-2xl block mt-1 ${accent ? 'text-concept-green' : 'text-concept-deep'}`}>
        {value != null ? (isCount ? Number(value).toLocaleString() : fmt(value)) : '—'}
      </span>
      {unavailable ? (
        <span className="font-mono text-[9px] text-amber-600 font-bold block mt-1">Temporarily unavailable — retrying</span>
      ) : (
        note ? <span className="font-mono text-[9px] text-concept-ink/40 block mt-1">{note}</span> : null
      )}
    </div>
  );
}

export default function AdminDashboard({ currentUser, selectedCurrency, formatCurrency, convertMinor, onBack }) {
  const API_BASE = '/api';

  const getAuthHeaders = () => {
    const token = localStorage.getItem('eduvista_token');
    return {
      'Content-Type': 'application/json',
      ...(token ? { 'Authorization': `Bearer ${token}` } : {})
    };
  };

  // Academy certificate (admin-only): the certificate data is fetched from
  // GET /api/admin/teachers/:id/certificate, which re-verifies certification
  // against the server's academy_progress records before issuing anything.
  // The PDF is produced by the browser's print dialog (Save as PDF) over a
  // print-isolated rendering of the certificate — the same print pattern
  // the Academy page already uses; there is no PDF library in this repo.
  const [certData, setCertData] = useState(null);
  const [certError, setCertError] = useState('');
  const [certLoading, setCertLoading] = useState(false);


  const openCertificate = async (teacher, { download = false } = {}) => {
    setCertError('');
    setCertLoading(true);
    try {
      const res = await fetch(`${API_BASE}/admin/teachers/${teacher.uid || teacher.id}/certificate`, {
        headers: getAuthHeaders()
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setCertError((body && body.error) || `Could not load the certificate (server returned ${res.status}).`);
        return;
      }
      setCertData(body.certificate);
      if (download) {
        // Let the certificate render before opening the print dialog.
        setTimeout(() => window.print(), 400);
      }
    } catch {
      setCertError('Could not load the certificate — network error. Please try again.');
    } finally {
      setCertLoading(false);
    }
  };

  // Academy practical marking queue (curriculum integration, Part 1):
  // pending practical submissions from GET /api/admin/academy/practicals,
  // marked via POST /api/admin/academy/practicals/:recordId/mark.
  const [practicalQueue, setPracticalQueue] = useState([]);
  const [practicalQueueLoaded, setPracticalQueueLoaded] = useState(false);
  const [expandedPractical, setExpandedPractical] = useState(null);
  const [practicalFeedback, setPracticalFeedback] = useState({});
  const [practicalMarkMsg, setPracticalMarkMsg] = useState('');
  const [practicalMarking, setPracticalMarking] = useState(null);

  const fetchPracticalQueue = async () => {
    try {
      const res = await fetch(`${API_BASE}/admin/academy/practicals`, { headers: getAuthHeaders() });
      const body = await res.json().catch(() => null);
      if (res.ok && body) setPracticalQueue(body.practicals || []);
    } catch {
      // Queue keeps its previous contents on a network error.
    } finally {
      setPracticalQueueLoaded(true);
    }
  };

  const markPractical = async (item, decision) => {
    const feedback = (practicalFeedback[item.recordId] || '').trim();
    if (decision === 'not-yet' && !feedback) {
      setPracticalMarkMsg('Feedback is required when returning a practical as Not yet — tell the teacher exactly what to fix.');
      return;
    }
    setPracticalMarkMsg('');
    setPracticalMarking(item.recordId);
    try {
      const res = await fetch(`${API_BASE}/admin/academy/practicals/${item.recordId}/mark`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ decision, feedback })
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setPracticalMarkMsg((body && body.error) || `Could not record the marking (server returned ${res.status}).`);
        return;
      }
      setPracticalMarkMsg(decision === 'passed'
        ? `Marked as passed for ${item.teacherName} — ${item.moduleTitle}.`
        : `Returned to ${item.teacherName} with feedback — ${item.moduleTitle}.`);
      setExpandedPractical(null);
      await fetchPracticalQueue();
    } catch {
      setPracticalMarkMsg('Could not record the marking — network error. Please try again.');
    } finally {
      setPracticalMarking(null);
    }
  };

  // Active sub-section view
  // Session continuity: resume on the section the admin last used.
  // Admin simplification (3 Dec 2026, Emmanuel-approved structure): five
  // destinations replace the eleven legacy tabs. A tab saved by session
  // continuity from the old layout maps onto its new home so a resumed
  // session lands somewhere sensible.
  const ADMIN_DESTINATIONS = ['overview', 'money', 'people', 'requests', 'tools'];
  const LEGACY_TAB_DESTINATIONS = {
    financials: 'money', disputes: 'money',
    vetting: 'people', users: 'people', 'teacher-waitlist': 'people',
    concierge: 'requests',
    emails: 'tools', b2b: 'tools', config: 'tools', compliance: 'tools', moderation: 'tools',
    groups: 'overview'
  };
  const [activeSubSection, setActiveSubSection] = useState(() => {
    const saved = getDashboardTab('Admin');
    if (ADMIN_DESTINATIONS.includes(saved)) return saved;
    return LEGACY_TAB_DESTINATIONS[saved] || 'overview';
  }); // 'overview' | 'money' | 'people' | 'requests' | 'tools'
  const [moneyTab, setMoneyTab] = useState('finance'); // 'finance' | 'disputes' | 'reconcile'
  const [peopleTab, setPeopleTab] = useState('teachers'); // 'teachers' | 'parents' | 'teacher-waitlist'
  const [teacherStatusFilter, setTeacherStatusFilter] = useState('pending'); // 'pending' | 'revision' | 'id_exceptions' | 'approved' | 'all'
  const [toolsTab, setToolsTab] = useState('email'); // 'maintenance' | 'email' | 'b2b'
  useEffect(() => { saveDashboardTab('Admin', activeSubSection); }, [activeSubSection]);

  useEffect(() => {
    if (activeSubSection === 'people') fetchPracticalQueue();
    // eslint-disable-next-line
  }, [activeSubSection]);
  const [b2bSubTab, setB2bSubTab] = useState('accounts'); // 'accounts' | 'api_manager'
  
  // Interactive mock lists
  const [applications, setApplications] = useState([]);
  
  const [selectedApp, setSelectedApp] = useState(null);
  const [rejectReason, setRejectReason] = useState('Blurry ID document');
  const [showRejectModal, setShowRejectModal] = useState(false);
  const [moderateTeacher, setModerateTeacher] = useState(null);
  const [moderateField, setModerateField] = useState('introVideo');
  const [moderateReason, setModerateReason] = useState('');
  const [loading, setLoading] = useState(false);


  // Educator In-Place Profile Editor
  const [isEditingProfile, setIsEditingProfile] = useState(false);
  const [editForm, setEditForm] = useState({
    name: '',
    subjects: '',
    curricula: '',
    rate: '',
    rateUsd: '',
    bio: ''
  });
  const [editSaving, setEditSaving] = useState(false);
  const [editSuccessMsg, setEditSuccessMsg] = useState('');

  useEffect(() => {
    if (selectedApp) {
      setEditForm({
        name: selectedApp.name || '',
        subjects: Array.isArray(selectedApp.subjects) ? selectedApp.subjects.join(', ') : (selectedApp.subjects || ''),
        curricula: Array.isArray(selectedApp.curricula) ? selectedApp.curricula.join(', ') : (selectedApp.curricula || ''),
        rate: selectedApp.rate ? String(Math.round(selectedApp.rate / 100)) : '4000',
        rateUsd: selectedApp.rateUsd ? String(Math.round(Number(selectedApp.rateUsd)) / 100) : '',
        bio: selectedApp.bio || ''
      });
      setIsEditingProfile(false);
      setEditSuccessMsg('');
      setTeacherEmailSubject('');
      setTeacherEmailMessage('');
      setTeacherEmailResult(null);
      setTeacherWhatsAppMessage('');
    }
  }, [selectedApp]);

  const handleSaveTeacherProfile = async (e) => {
    if (e && e.preventDefault) e.preventDefault();
    if (!selectedApp) return;
    // Bio maximum (Emmanuel, 4 Dec 2026): admin edits are held to the
    // same cap as teacher saves.
    if (!isBioWithinMax(editForm.bio)) {
      alert(bioTooLongMessage(editForm.bio));
      return;
    }
    setEditSaving(true);
    setEditSuccessMsg('');
    try {
      const rawRateNaira = parseInt(editForm.rate, 10) || 4000;
      const rateMinor = rawRateNaira * 100;
      const parsedSubjects = editForm.subjects.split(',').map(s => s.trim()).filter(Boolean);
      const parsedCurricula = editForm.curricula.split(',').map(c => c.trim()).filter(Boolean);

      const payload = {
        name: editForm.name.trim(),
        subjects: parsedSubjects,
        curricula: parsedCurricula,
        rate: rateMinor,
        hourlyRate: rateMinor,
        // Dual pricing: the teacher's USD international rate, dollars →
        // cents (blank = unset). The endpoint validates strictly.
        rateUsd: Math.round((Number(editForm.rateUsd) || 0) * 100),
        bio: editForm.bio.trim()
      };

      const res = await fetch(`${API_BASE}/admin/teachers/${selectedApp.uid || selectedApp.id}/update`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify(payload)
      });

      const data = await res.json();
      if (res.ok) {
        setApplications(prev => prev.map(a => {
          if (a.uid === selectedApp.uid || a.id === selectedApp.id) {
            return { ...a, ...payload };
          }
          return a;
        }));
        setSelectedApp(prev => ({ ...prev, ...payload }));
        setEditSuccessMsg('Profile updated and synchronized live successfully!');
        setTimeout(() => {
          setIsEditingProfile(false);
          setEditSuccessMsg('');
        }, 1500);
      } else {
        alert(data.error || 'Failed to update teacher profile');
      }
    } catch (err) {
      console.error("Save profile error:", err);
      alert('An unexpected error occurred while saving profile.');
    } finally {
      setEditSaving(false);
    }
  };

  // Financial Stats & Chart Currency Filter

  // Payout Queue State
  const [payouts, setPayouts] = useState([]);
  const [paystackAvailableMinor, setPaystackAvailableMinor] = useState(null);
  const [bulkApproving, setBulkApproving] = useState(false);

  // Admin Wallet State
  const [adminWalletBalance, setAdminWalletBalance] = useState(0);
  const [adminPayoutMethod, setAdminPayoutMethod] = useState('Paystack Bank Account');
  const [adminWithdrawAmount, setAdminWithdrawAmount] = useState('');
  const [adminPayoutMessage, setAdminPayoutMessage] = useState('');
  const [isRequestingAdminPayout, setIsRequestingAdminPayout] = useState(false);
  const [adminAccountNumber, setAdminAccountNumber] = useState('');
  const [adminAccountName, setAdminAccountName] = useState('');
  const [adminSelectedBankCode, setAdminSelectedBankCode] = useState('058');
  const [adminSelectedBankName, setAdminSelectedBankName] = useState('Guaranty Trust Bank (GTBank)');

  // Disputes State
  const [disputes, setDisputes] = useState([]);

  // Active 24h Escrow Holds & Payout Transfer State
  const [activeEscrowHolds, setActiveEscrowHolds] = useState([]);
  const [isRunningEscrowCron, setIsRunningEscrowCron] = useState(false);
  const [transferringPayoutId, setTransferringPayoutId] = useState(null);
  const [recheckingPayoutId, setRecheckingPayoutId] = useState(null);

  // B2B school partnerships
  const [b2bSchools, setB2bSchools] = useState([]);
  const [selectedB2bSchool, setSelectedB2bSchool] = useState(null);
  const [newSchoolName, setNewSchoolName] = useState('');
  const [newSchoolContact, setNewSchoolContact] = useState('');
  const [newSchoolContract, setNewSchoolContract] = useState('');
  const [newSchoolFee, setNewSchoolFee] = useState('');
  const [newSchoolStudentsLimit, setNewSchoolStudentsLimit] = useState('100');
  const [newSchoolTeachersList, setNewSchoolTeachersList] = useState('Mr. Adebayo Okafor, Mrs. Chioma');

  // Policy configuration cancel overrides & Session refund Calculator
  const [refundCalcCost, setRefundCalcCost] = useState('4000'); // in NGN raw
  const [refundCalcDeduct, setRefundCalcDeduct] = useState('15'); // percent
  const [refundCalcResult, setRefundCalcResult] = useState(3400);

  // Email Client state variables
  const [sentEmails, setSentEmails] = useState([]);
  const [platformUsers, setPlatformUsers] = useState([]);
  const [selectedUserForWelcome, setSelectedUserForWelcome] = useState('');
  const [selectedUserForNotif, setSelectedUserForNotif] = useState('all');
  const [notifTitle, setNotifTitle] = useState('');
  const [notifBody, setNotifBody] = useState('');
  const [sendingWelcome, setSendingWelcome] = useState(false);
  const [sendingNotif, setSendingNotif] = useState(false);
  const [emailSearch, setEmailSearch] = useState('');
  const [selectedViewEmail, setSelectedViewEmail] = useState(null);
  const [emailLogsLoading, setEmailLogsLoading] = useState(false);

  // Announcement composer state (prefilled with the share-kit launch copy)
  const [annAudience, setAnnAudience] = useState('approved_teachers');
  const [annSubject, setAnnSubject] = useState(ANNOUNCEMENT_PREFILL_SUBJECT);
  const [annBody, setAnnBody] = useState(ANNOUNCEMENT_PREFILL_BODY);
  const [annNotifText, setAnnNotifText] = useState(ANNOUNCEMENT_PREFILL_NOTIFICATION);
  const [annCount, setAnnCount] = useState(null);
  const [annSending, setAnnSending] = useState(false);
  const [annResult, setAnnResult] = useState(null);

  // Per-teacher contact composer (dossier): a direct email to the selected
  // teacher's signup address, and a WhatsApp hand-off message.
  const [teacherEmailSubject, setTeacherEmailSubject] = useState('');
  const [teacherEmailMessage, setTeacherEmailMessage] = useState('');
  const [teacherEmailSending, setTeacherEmailSending] = useState(false);
  const [teacherEmailResult, setTeacherEmailResult] = useState(null); // { ok, text }
  const [teacherWhatsAppMessage, setTeacherWhatsAppMessage] = useState('');

  // Years-of-experience backfill panel state. yearsPlan holds the last
  // dry-run response (nothing was written); yearsResult holds the last
  // apply response. A successful apply clears yearsPlan, so a fresh
  // dry-run is required before applying again.
  const [yearsPlan, setYearsPlan] = useState(null);
  const [yearsResult, setYearsResult] = useState(null);
  const [yearsRunning, setYearsRunning] = useState(false);
  const [yearsApplying, setYearsApplying] = useState(false);

  // Wallet balance reset panel state. Two-step confirm: the first click
  // arms the panel (walletResetArmed), the second executes. The result
  // holds the endpoint's summary for display; it is never re-submitted.
  const [walletResetArmed, setWalletResetArmed] = useState(false);
  const [walletResetRunning, setWalletResetRunning] = useState(false);
  const [walletResetResult, setWalletResetResult] = useState(null);

  // Payment reconciliation panel state. reconcileRef holds the Paystack
  // reference the admin pasted; the first click arms the confirmation
  // (reconcileArmed), the second executes. reconcileResult holds the
  // endpoint's outcome for display; it is never re-submitted.
  const [reconcileRef, setReconcileRef] = useState('');
  const [reconcileArmed, setReconcileArmed] = useState(false);
  const [reconcileRunning, setReconcileRunning] = useState(false);
  const [reconcileResult, setReconcileResult] = useState(null);

  // Registered Parents Registry state (Phase 2: parents only — the
  // teachers registry view of the same records was removed; teachers
  // live in the one People › Teachers list)
  const [parentsList, setParentsList] = useState([]);
  const [userSearchQuery, setUserSearchQuery] = useState('');

  const downloadParentsCsv = () => {
    if (!parentsList || parentsList.length === 0) {
      triggerToast('No registered parents found to export.');
      return;
    }
    const headers = ['UID', 'Name', 'Email', 'Phone', 'Students/Children', 'Wallet Balance (NGN)', 'Total Bookings', 'Registration Date'];
    const rows = parentsList.map(p => [
      `"${p.uid || ''}"`,
      `"${(p.name || '').replace(/"/g, '""')}"`,
      `"${(p.email || '').replace(/"/g, '""')}"`,
      `"${(p.phone || '').replace(/"/g, '""')}"`,
      `"${Array.isArray(p.students) ? p.students.join('; ') : ''}"`,
      p.walletBalance ? Math.round(p.walletBalance / 100) : 0,
      p.totalBookings || 0,
      `"${p.createdAt ? new Date(p.createdAt).toLocaleDateString() : ''}"`
    ]);
    const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map(e => e.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `eduvista-registered-parents-${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    triggerToast('✓ Parents directory CSV exported successfully.');
  };

  const downloadTeachersCsv = () => {
    if (!applications || applications.length === 0) {
      triggerToast('No registered teachers found to export.');
      return;
    }
    const headers = ['UID', 'Name', 'Username', 'Email', 'Phone/WhatsApp', 'Location', 'Status', 'Tier', 'Hourly Rate (NGN)', 'Subjects', 'Curricula', 'Lesson Modes', 'Trust Shield', 'Joined Date'];
    const rows = applications.map(t => [
      `"${t.uid || t.id || ''}"`,
      `"${(t.name || '').replace(/"/g, '""')}"`,
      `"${(t.username || '').replace(/"/g, '""')}"`,
      `"${(t.email || '').replace(/"/g, '""')}"`,
      `"${(t.whatsapp || t.phone || '').replace(/"/g, '""')}"`,
      `"${(t.location || '').replace(/"/g, '""')}"`,
      `"${t.status || (t.verified ? 'verified' : 'pending')}"`,
      `"${t.tier || 'Standard'}"`,
      Number(t.rate) ? Math.round(Number(t.rate) / 100) : 4000,
      `"${Array.isArray(t.subjects) ? t.subjects.join('; ') : ''}"`,
      `"${Array.isArray(t.curricula) ? t.curricula.join('; ') : ''}"`,
      `"${Array.isArray(t.lessonModes) ? t.lessonModes.join('; ') : (t.online !== false ? 'online' : '')}"`,
      `"${(t.verified || t.status === 'verified') ? '4/4' : '3/4'}"`,
      `"${t.createdAt ? new Date(t.createdAt).toLocaleDateString() : ''}"`
    ]);
    const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map(e => e.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `eduvista-registered-teachers-${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    triggerToast('✓ Teachers directory CSV exported successfully.');
  };

  const handleClearParents = async () => {
    if (!window.confirm("Are you sure you want to clear all mock/test parent accounts? This action cannot be undone.")) return;
    try {
      const res = await fetch(`${API_BASE}/admin/parents/clear`, {
        method: 'POST',
        headers: getAuthHeaders(),
        // The server requires this explicit confirmation phrase (F-14)
        // and only removes test-pattern parent records.
        body: JSON.stringify({ confirm: 'CLEAR_PARENT_TEST_DATA' })
      });
      if (res.ok) {
        triggerToast("✓ Test parent data cleared.");
        fetchAdminData();
      }
    } catch (e) {
      console.error(e);
      triggerToast("Failed to clear parent data.");
    }
  };

  // Permanently delete one user account (server cascades to their
  // teacher/parent profile, children, wallet, notifications and Academy
  // progress, and refuses accounts with money still in motion).
  const [deletingUserUid, setDeletingUserUid] = useState(null);
  const handleDeleteUser = async (target) => {
    if (!target?.uid || deletingUserUid) return;
    const label = target.email ? `${target.name || 'User'} (${target.email})` : (target.name || target.uid);
    if (!window.confirm(`Permanently delete ${label}?\n\nThis removes the account completely — their teacher/parent profile, registered children and wallet will also be removed. This cannot be undone.`)) return;
    setDeletingUserUid(target.uid);
    try {
      const res = await fetch(`${API_BASE}/admin/users/${encodeURIComponent(target.uid)}`, {
        method: 'DELETE',
        headers: getAuthHeaders()
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        const removed = data.removed || {};
        const total = Object.values(removed).reduce((sum, n) => sum + (Number(n) || 0), 0);
        triggerToast(`✓ Deleted ${target.email || target.name || target.uid} — ${total} record(s) removed.`);
        fetchAdminData();
        fetchEmailData();
      } else {
        triggerToast(data.error || "Failed to delete user.");
      }
    } catch (e) {
      console.error(e);
      triggerToast("Failed to delete user. Please check your connection.");
    } finally {
      setDeletingUserUid(null);
    }
  };

  const filteredParents = useMemo(() => {
    if (!parentsList) return [];
    if (!userSearchQuery.trim()) return parentsList;
    const q = userSearchQuery.toLowerCase().trim();
    return parentsList.filter(p => 
      (p.name || '').toLowerCase().includes(q) ||
      (p.email || '').toLowerCase().includes(q) ||
      (p.phone || '').toLowerCase().includes(q)
    );
  }, [parentsList, userSearchQuery]);

  // Real vetting pre-checks for the selected application — computed from
  // the application's own data plus the account lists already loaded.
  // (Replaces the phantom geminiBioScore / idMatch / duplicateCheck fields,
  // which no code ever computed.)
  const selectedAppPrechecks = useMemo(() => {
    if (!selectedApp) return null;
    return computeVettingPrechecks(selectedApp, [...(applications || []), ...(platformUsers || [])]);
  }, [selectedApp, applications, platformUsers]);

  // The video the dossier plays: resolved across the playable mirror
  // and the application's submitted upload/YouTube link, so a
  // submitted Cloudinary upload is visible here even when its mirror
  // was never written (Modesayo, 28 Dec 2026).
  const selectedAppVideoUrl = resolveIntroVideoUrl(selectedApp);

  // Automated identity verification (Dojah) — the record is written only
  // by the server-side verification service. An "exception" is any case a
  // human must decide: overall review/failed, or any single check in
  // review/failed even if another check passed.
  const hasVerificationException = (app) => {
    const v = app?.verification;
    if (!v || typeof v !== 'object') return false;
    if (v.status === 'review' || v.status === 'failed') return true;
    const checks = v.checks || {};
    return ['nin', 'ninSelfie', 'liveness'].some(k => checks[k]?.status === 'review' || checks[k]?.status === 'failed');
  };

  const fetchEmailData = async () => {
    try {
      setEmailLogsLoading(true);
      const headers = getAuthHeaders();
      
      const usersRes = await fetch(`${API_BASE}/admin/users`, { headers });
      if (usersRes.ok) {
        const usersData = await usersRes.json();
        setPlatformUsers(usersData);
        if (usersData.length > 0 && !selectedUserForWelcome) {
          setSelectedUserForWelcome(usersData[0].uid);
        }
      }
      
      const emailsRes = await fetch(`${API_BASE}/admin/emails`, { headers });
      if (emailsRes.ok) {
        const emailsData = await emailsRes.json();
        emailsData.sort((a, b) => new Date(b.sentAt) - new Date(a.sentAt));
        setSentEmails(emailsData);
      }
    } catch (err) {
      console.warn("Failed to fetch email client data:", err);
    } finally {
      setEmailLogsLoading(false);
    }
  };

  // Concierge Tutor Requests Matching CRM State
  const [tutorRequests, setTutorRequests] = useState([]);
  const [loadingRequests, setLoadingRequests] = useState(false);
  const [selectedRequestForMatch, setSelectedRequestForMatch] = useState(null);
  const [conciergeStatusFilter, setConciergeStatusFilter] = useState('all');
  const [selectedTutorsForProposal, setSelectedTutorsForProposal] = useState([]);
  // Home-lessons match approval: which card has the disapprove-reason
  // box open, and the reason being typed (a reason is required).
  const [disapproveBoxFor, setDisapproveBoxFor] = useState(null);
  const [disapproveReason, setDisapproveReason] = useState('');
  // Decline Request: which card has the decline-reason box open, and
  // the reason being typed (required, recorded with the decision —
  // the requester is told courteously, never sent the internal note).
  const [declineBoxFor, setDeclineBoxFor] = useState(null);
  const [declineReason, setDeclineReason] = useState('');

  const fetchTutorRequests = async () => {
    setLoadingRequests(true);
    try {
      const res = await fetch(`${API_BASE}/tutor-requests`, {
        headers: getAuthHeaders()
      });
      if (res.ok) {
        const data = await res.json();
        setTutorRequests(Array.isArray(data) ? data : []);
      }
    } catch (err) {
      console.warn("Failed to fetch tutor requests:", err);
    } finally {
      setLoadingRequests(false);
    }
  };

  useEffect(() => {
    fetchTutorRequests();
  }, []);

  useEffect(() => {
    if (activeSubSection === 'requests') {
      fetchTutorRequests();
    }
  }, [activeSubSection]);

  // Teacher Waitlist (country step, 3 Dec 2026): non-Nigerian teacher
  // applicants routed here from registration — the Ring 2 demand map.
  // Read-only list; entries are created by POST /api/teacher-waitlist.
  // Since non-Nigerian onboarding opened (5 Dec 2026) the list is a
  // HISTORICAL record — those teachers can now simply register; no
  // new entries arrive from the signup flow.
  const [teacherWaitlist, setTeacherWaitlist] = useState([]);
  const [loadingWaitlist, setLoadingWaitlist] = useState(false);

  const fetchTeacherWaitlist = async () => {
    setLoadingWaitlist(true);
    try {
      const res = await fetch(`${API_BASE}/teacher-waitlist`, {
        headers: getAuthHeaders()
      });
      if (res.ok) {
        const data = await res.json();
        setTeacherWaitlist(Array.isArray(data) ? data : []);
      }
    } catch (err) {
      console.warn("Failed to fetch teacher waitlist:", err);
    } finally {
      setLoadingWaitlist(false);
    }
  };

  useEffect(() => {
    fetchTeacherWaitlist();
    // eslint-disable-next-line
  }, []);

  useEffect(() => {
    if (peopleTab === 'teacher-waitlist') {
      fetchTeacherWaitlist();
    }
    // eslint-disable-next-line
  }, [peopleTab]);

  const handleUpdateRequestStatus = async (requestId, status, matchedIds = null) => {
    try {
      const bodyPayload = { status };
      if (matchedIds !== null) {
        bodyPayload.matchedTeacherIds = matchedIds;
      }
      const res = await fetch(`${API_BASE}/tutor-requests/${requestId}`, {
        method: 'PATCH',
        headers: getAuthHeaders(),
        body: JSON.stringify(bodyPayload)
      });
      if (res.ok) {
        setTutorRequests(prev => prev.map(r => r.id === requestId ? { ...r, ...bodyPayload } : r));
      }
    } catch (err) {
      console.error("Failed to update tutor request status:", err);
    }
  };

  // L4-2: assign one tutor from the persisted smart-match shortlist.
  // The server records assignedTeacherId/assignedAt, moves the request to
  // 'Matched', and notifies the teacher + parent. HOME LESSONS exception:
  // the assignment only PROPOSES the match — the server holds the status
  // at 'Pending Match' with matchApprovalStatus 'Awaiting Approval' and
  // notifies nobody until an admin approves (handleMatchDecision). The
  // server's returned record is authoritative either way, so local state
  // is replaced from the response rather than assumed.
  const handleAssignTutor = async (requestId, teacherId) => {
    try {
      const res = await fetch(`${API_BASE}/tutor-requests/${requestId}`, {
        method: 'PATCH',
        headers: getAuthHeaders(),
        body: JSON.stringify({ assignedTeacherId: teacherId, status: 'Matched' })
      });
      if (res.ok) {
        const data = await res.json().catch(() => null);
        setTutorRequests(prev => prev.map(r => r.id === requestId
          ? (data?.request ? { ...r, ...data.request } : { ...r, assignedTeacherId: teacherId, assignedAt: new Date().toISOString(), status: 'Matched' })
          : r));
      }
    } catch (err) {
      console.error("Failed to assign tutor:", err);
    }
  };

  // Home-lessons match decision: approve finalises the match (server
  // moves it to 'Matched' and notifies tutor + parent); disapprove
  // requires a reason, unassigns the tutor and returns the request to
  // 'Pending Match'. Both decisions are audit-logged server-side on the
  // request's matchApprovalLog.
  const handleMatchDecision = async (requestId, decision) => {
    const reason = disapproveReason.trim();
    if (decision === 'disapprove' && !reason) {
      alert('A reason is required to disapprove a match — it is recorded with the decision.');
      return;
    }
    try {
      const res = await fetch(`${API_BASE}/tutor-requests/${requestId}`, {
        method: 'PATCH',
        headers: getAuthHeaders(),
        body: JSON.stringify(decision === 'disapprove'
          ? { matchDecision: 'disapprove', matchDecisionReason: reason }
          : { matchDecision: 'approve' })
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.request) {
        setTutorRequests(prev => prev.map(r => r.id === requestId ? { ...r, ...data.request } : r));
        setDisapproveBoxFor(null);
        setDisapproveReason('');
      } else {
        alert(data?.error || 'Failed to record the match decision. Please try again.');
      }
    } catch (err) {
      console.error("Failed to record match decision:", err);
      alert('Failed to record the match decision. Please try again.');
    }
  };

  // Decline Request: closes the REQUEST itself (the match decision
  // above only settles a proposed match). A reason is required; the
  // server records it on the request's requestDecisionLog, clears any
  // unapproved proposal, and notifies the requester in-app + email.
  const handleDeclineRequest = async (requestId) => {
    const reason = declineReason.trim();
    if (!reason) {
      alert('A reason is required to decline a request — it is recorded with the decision.');
      return;
    }
    try {
      const res = await fetch(`${API_BASE}/tutor-requests/${requestId}`, {
        method: 'PATCH',
        headers: getAuthHeaders(),
        body: JSON.stringify({ requestDecision: 'decline', requestDecisionReason: reason })
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.request) {
        setTutorRequests(prev => prev.map(r => r.id === requestId ? { ...r, ...data.request } : r));
        setDeclineBoxFor(null);
        setDeclineReason('');
      } else {
        alert(data?.error || 'Failed to decline the request. Please try again.');
      }
    } catch (err) {
      console.error("Failed to decline tutor request:", err);
      alert('Failed to decline the request. Please try again.');
    }
  };

  // Internal response-time visibility (no customer-facing time promise is
  // made — Emmanuel removed the "Matched in 4h" promise on 2 Dec 2026):
  // how long a request has been waiting, flagged overdue for the ops team
  // when it sits unassigned after 4 hours.
  const requestAge = (req) => {
    const ts = new Date(req.submittedAt || req.createdAt).getTime();
    if (!Number.isFinite(ts)) return { label: '', overdue: false };
    const ms = Date.now() - ts;
    const mins = Math.floor(ms / 60000);
    const label = mins < 60
      ? `${Math.max(mins, 0)}m old`
      : mins < 60 * 24
        ? `${Math.floor(mins / 60)}h ${mins % 60}m old`
        : `${Math.floor(mins / (60 * 24))}d ${Math.floor((mins % (60 * 24)) / 60)}h old`;
    const overdue = (!req.assignedTeacherId || req.matchApprovalStatus === 'Awaiting Approval') && req.status !== 'Closed' && req.status !== 'Matched' && req.status !== 'Declined' && ms > 4 * 60 * 60 * 1000;
    return { label, overdue };
  };

  useEffect(() => {
    if (toolsTab === 'email') {
      fetchEmailData();
    }
  }, [toolsTab]);

  const handleSendWelcomeEmail = async (e) => {
    e.preventDefault();
    if (!selectedUserForWelcome) return;
    const targetUser = platformUsers.find(u => u.uid === selectedUserForWelcome);
    if (!targetUser) return;
    
    setSendingWelcome(true);
    try {
      const res = await fetch(`${API_BASE}/admin/emails/send-welcome`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          email: targetUser.email,
          displayName: targetUser.displayName,
          role: targetUser.role
        })
      });
      if (res.ok) {
        alert(`Welcome email successfully queued for ${targetUser.displayName} (${targetUser.email})`);
        fetchEmailData();
      } else {
        const data = await res.json();
        alert(`Failed to send email: ${data.error}`);
      }
    } catch (err) {
      console.error(err);
      alert("Network connection error sending welcome email.");
    } finally {
      setSendingWelcome(false);
    }
  };

  const handleSendNotification = async (e) => {
    e.preventDefault();
    if (!notifTitle.trim() || !notifBody.trim()) {
      alert("Title and message are required.");
      return;
    }
    
    setSendingNotif(true);
    try {
      const res = await fetch(`${API_BASE}/admin/emails/send-notification`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          userId: selectedUserForNotif,
          title: notifTitle,
          body: notifBody
        })
      });
      if (res.ok) {
        alert("Notification & email update broadcast successfully completed.");
        setNotifTitle('');
        setNotifBody('');
        fetchEmailData();
      } else {
        const data = await res.json();
        alert(`Failed to send notification: ${data.error}`);
      }
    } catch (err) {
      console.error(err);
      alert("Network connection error broadcasting notification.");
    } finally {
      setSendingNotif(false);
    }
  };

  // Announcement composer: live recipient count for the chosen audience.
  useEffect(() => {
    if (toolsTab !== 'email') return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`${API_BASE}/admin/announcements/count?audience=${annAudience}`, { headers: getAuthHeaders() });
        if (res.ok) {
          const data = await res.json();
          if (!cancelled) setAnnCount(data.recipients);
        }
      } catch {
        if (!cancelled) setAnnCount(null);
      }
    })();
    return () => { cancelled = true; };
  }, [toolsTab, annAudience]);

  const handleSendAnnouncement = async (e) => {
    e.preventDefault();
    if (!annSubject.trim() || !annBody.trim()) {
      alert("Announcement subject and body are required.");
      return;
    }
    const countLabel = annCount === null ? 'the selected audience' : `${annCount} recipient${annCount === 1 ? '' : 's'}`;
    const confirmed = window.confirm(
      `Send this announcement to ${countLabel} (${ANNOUNCEMENT_AUDIENCE_LABELS[annAudience]})?\n\nEach recipient gets an email and an in-app notification. An identical re-send within 10 minutes is ignored.`
    );
    if (!confirmed) return;

    setAnnSending(true);
    setAnnResult(null);
    try {
      const res = await fetch(`${API_BASE}/admin/announcements`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          audience: annAudience,
          subject: annSubject,
          body: annBody,
          notificationText: annNotifText
        })
      });
      const data = await res.json();
      if (res.ok) {
        setAnnResult(data);
        fetchEmailData();
      } else {
        alert(`Failed to send announcement: ${data.error}`);
      }
    } catch (err) {
      console.error(err);
      alert("Network connection error sending announcement.");
    } finally {
      setAnnSending(false);
    }
  };

  // Per-teacher direct email: POSTs to the admin-only endpoint, which
  // sends via the shared mailer (and lands in the sent-emails log). The
  // result line is honest about the no-provider case — the mailer records
  // not_sent_no_provider and the endpoint reports sent:false.
  const handleSendTeacherEmail = async (e) => {
    if (e && e.preventDefault) e.preventDefault();
    if (!selectedApp) return;
    if (!teacherEmailSubject.trim() || !teacherEmailMessage.trim()) {
      setTeacherEmailResult({ ok: false, text: 'Subject and message are required.' });
      return;
    }
    setTeacherEmailSending(true);
    setTeacherEmailResult(null);
    try {
      const res = await fetch(`${API_BASE}/admin/teachers/${selectedApp.uid || selectedApp.id}/email`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ subject: teacherEmailSubject, message: teacherEmailMessage })
      });
      const data = await res.json();
      if (res.ok) {
        if (data.sent) {
          setTeacherEmailResult({ ok: true, text: `Email sent to ${data.to}. It is recorded in the sent-emails log.` });
          setTeacherEmailSubject('');
          setTeacherEmailMessage('');
        } else {
          setTeacherEmailResult({ ok: false, text: 'No mail provider is configured, so this email was NOT sent. The attempt is recorded in the sent-emails log.' });
        }
        fetchEmailData();
      } else {
        setTeacherEmailResult({ ok: false, text: data.error || 'Failed to send email.' });
      }
    } catch (err) {
      console.error(err);
      setTeacherEmailResult({ ok: false, text: 'Network connection error sending email.' });
    } finally {
      setTeacherEmailSending(false);
    }
  };

  // Years-of-experience backfill: dry-run first (writes nothing, returns
  // the plan for review), then apply. Apply is only offered while a
  // dry-run from this session reported at least one change.
  const handleYearsBackfillDryRun = async () => {
    setYearsRunning(true);
    setYearsResult(null);
    try {
      const res = await fetch(`${API_BASE}/admin/years-backfill`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ apply: false })
      });
      const data = await res.json();
      if (res.ok) {
        setYearsPlan(data);
      } else {
        alert(`Failed to run backfill dry-run: ${data.error}`);
      }
    } catch (err) {
      console.error(err);
      alert("Network connection error running backfill dry-run.");
    } finally {
      setYearsRunning(false);
    }
  };

  const handleYearsBackfillApply = async () => {
    const changeCount = yearsPlan ? yearsPlan.changes.length : 0;
    const confirmed = window.confirm(
      `Apply the years-of-experience backfill?\n\nThis writes the canonical yearsExperience value for ${changeCount} teacher record${changeCount === 1 ? '' : 's'}, copied from the values they stated on their applications. Records that already have a canonical value are never touched.`
    );
    if (!confirmed) return;

    setYearsApplying(true);
    try {
      const res = await fetch(`${API_BASE}/admin/years-backfill`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ apply: true })
      });
      const data = await res.json();
      if (res.ok) {
        setYearsResult(data);
        setYearsPlan(null);
      } else {
        alert(`Failed to apply backfill: ${data.error}`);
      }
    } catch (err) {
      console.error(err);
      alert("Network connection error applying backfill.");
    } finally {
      setYearsApplying(false);
    }
  };

  // Wallet balance reset: zeroes every resolvable parent wallet balance
  // (escrow is never touched; orphan wallets with no matching user record
  // are skipped and reported). The server requires the exact confirmation
  // phrase and writes an audit ledger row per account before zeroing it.
  const handleWalletResetExecute = async () => {
    setWalletResetRunning(true);
    try {
      const res = await fetch(`${API_BASE}/admin/wallets/reset-all`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ confirm: 'RESET_ALL_WALLET_BALANCES' })
      });
      const data = await res.json();
      if (res.ok) {
        setWalletResetResult(data);
        setWalletResetArmed(false);
        fetchAdminData();
      } else {
        alert(`Failed to reset wallet balances: ${data.error}`);
      }
    } catch (err) {
      console.error(err);
      alert("Network connection error resetting wallet balances.");
    } finally {
      setWalletResetRunning(false);
    }
  };

  // Payment reconciliation: the server verifies the pasted reference
  // with Paystack server-to-server and runs the charge through the same
  // crediting path as the webhook. Exactly-once — reconciling an
  // already-credited reference reports 'already_credited' and writes
  // nothing. This moves real money, hence the two-step confirm.
  const handlePaymentReconcile = async () => {
    const reference = reconcileRef.trim();
    if (!reference) return;
    setReconcileRunning(true);
    try {
      const res = await fetch(`${API_BASE}/admin/payments/reconcile`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ reference })
      });
      const data = await res.json();
      if (res.ok || data?.status) {
        // Any body carrying an outcome status (including the 503
        // payer_lookup_unavailable refusal) belongs in the outcome
        // panel, where its reason and message render — not in an alert.
        setReconcileResult(data);
        setReconcileArmed(false);
        fetchAdminData();
      } else {
        alert(`Failed to reconcile payment: ${data.error || data.message || 'unknown error'}`);
      }
    } catch (err) {
      console.error(err);
      alert("Network connection error reconciling payment.");
    } finally {
      setReconcileRunning(false);
    }
  };

  // Dynamic Admin Platform Statistics. Null until the first successful
  // /admin/stats response: the stat cards render an unknown state ("—")
  // instead of placeholder numbers, so a failed stats request can never
  // sit on screen masquerading as real platform figures.
  const [adminStats, setAdminStats] = useState(null);

  // Admin Money View (GET /api/admin/money): totals + period flows +
  // revenue block. Null until the first successful response — the cards
  // render "—" rather than placeholder figures, same honesty rule as
  // adminStats. Period boundaries are Africa/Lagos calendar windows
  // resolved server-side; 'custom' applies only via its Apply button so
  // a half-typed date range never fires a request.
  const [moneyData, setMoneyData] = useState(null);
  const [moneyPeriod, setMoneyPeriod] = useState('month');
  const [moneyFrom, setMoneyFrom] = useState('');
  const [moneyTo, setMoneyTo] = useState('');
  const [moneyError, setMoneyError] = useState('');

  // Manual commission release (5 Dec 2026): commission is retained on
  // the platform until the admin releases it to the owner's bank
  // account with this button — the daily auto-sweep no longer moves
  // it. The result message states exactly what the server reported,
  // including the honest "not configured" state when the
  // COMMISSION_SWEEP_* env vars are absent.
  const [commissionRelease, setCommissionRelease] = useState({ status: 'idle', message: '' });

  const handleReleaseCommission = async () => {
    setCommissionRelease({ status: 'working', message: '' });
    try {
      const res = await fetch(`${API_BASE}/admin/commission/release`, {
        method: 'POST',
        headers: { ...getAuthHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = await res.json().catch(() => ({}));
      if (expireSessionIfRejected(res.status, data)) return;
      if (!res.ok) {
        setCommissionRelease({ status: 'error', message: data.error || 'Commission release failed. No funds were marked swept unless Paystack confirmed a transfer.' });
        return;
      }
      if (data.configured === false) {
        setCommissionRelease({ status: 'error', message: data.error || 'Commission release is not configured on the server yet.' });
        return;
      }
      // Evidence line (7 Dec 2026, stuck-sweep fix): the release
      // response carries what Paystack actually said — its transfer
      // status and its verbatim message — so the admin sees the
      // evidence behind the state, never a bare "in flight" with
      // nothing behind it (the ₦31.50 sweep looped on exactly that).
      const evidenceDetail = [
        data.paystackStatus ? `Paystack status: ${data.paystackStatus}` : null,
        data.initiateError ? `Paystack said: ${data.initiateError}` : null,
        !data.initiateError && data.paystackEvidence?.byReference?.message ? `Paystack said: ${data.paystackEvidence.byReference.message}` : null,
        !data.initiateError && !data.paystackEvidence?.byReference?.message && data.paystackEvidence?.byList?.message ? `Transfers list: ${data.paystackEvidence.byList.message}` : null,
        data.verifyReason ? `Check: ${data.verifyReason}` : null,
      ].filter(Boolean).join(' · ');
      const withEvidence = (msg) => (evidenceDetail ? `${msg} (${evidenceDetail})` : msg);
      if (data.reason === 'nothing_to_sweep') {
        // If this press first reconciled an earlier sweep to a
        // Paystack-confirmed success, say so — that money moved on the
        // earlier transfer, not on a new one.
        const reconciledSweep = (data.reconciled || []).find((r) => r.outcome === 'success');
        setCommissionRelease({ status: 'done', message: reconciledSweep
          ? 'Released — Paystack confirms the earlier commission transfer succeeded, and there is no further unreleased commission right now.'
          : 'Nothing to release — there is no unreleased settled commission right now.' });
      } else if (data.reason === 'stuck_sweep_unresolved') {
        setCommissionRelease({ status: 'error', message: withEvidence(data.stuckClassification === 'nonfinal'
          ? `A previous commission transfer (reference ${data.stuckSweepId}) is still in flight at Paystack, so nothing new was swept. It is marked swept only when Paystack confirms it — run Release again later and it will reconcile first.`
          : `A previous commission sweep (reference ${data.stuckSweepId}) could not be verified against Paystack, so nothing was changed and nothing new was swept. Run Release again later and it will reconcile first.`) });
      } else if (data.status === 'pending' || data.status === 'initiated') {
        // The sweep ran but Paystack has not confirmed the transfer —
        // nothing is marked swept until it does (7 Dec 2026: never
        // announce an unconfirmed transfer as released).
        setCommissionRelease({ status: 'done', message: withEvidence('The commission transfer is in flight at Paystack. Commission is marked swept only when Paystack confirms it — run Release again later and it will reconcile before sweeping anything new.') });
      } else if (data.status === 'failed') {
        setCommissionRelease({ status: 'error', message: data.error || 'The commission transfer failed at Paystack. Nothing was marked swept.' });
      } else if (data.success) {
        setCommissionRelease({ status: 'done', message: `Released ${formatCurrency(convertMinor(data.totalMinor || 0, selectedCurrency), selectedCurrency)} of retained commission to the configured bank account.` });
      } else {
        setCommissionRelease({ status: 'error', message: data.error || `Release did not complete (${data.reason || 'unknown reason'}). Commission is only marked swept when Paystack confirms the transfer.` });
      }
      fetchMoneyView(moneyPeriod, moneyFrom, moneyTo);
    } catch (e) {
      console.warn('Commission release failed:', e);
      setCommissionRelease({ status: 'error', message: 'Commission release could not be reached. Please retry.' });
    }
  };

  const fetchMoneyView = async (period, from, to) => {
    try {
      const params = new URLSearchParams({ period });
      if (period === 'custom') {
        if (from) params.set('from', from);
        if (to) params.set('to', to);
      }
      const res = await fetch(`${API_BASE}/admin/money?${params.toString()}`, { headers: getAuthHeaders() });
      if (res.ok) {
        setMoneyData(await res.json());
        setMoneyError('');
      } else {
        const errData = await res.json().catch(() => ({}));
        if (expireSessionIfRejected(res.status, errData)) return;
        setMoneyError(errData.error || 'The money view could not be loaded.');
      }
    } catch (e) {
      console.warn('Failed to fetch admin money view:', e);
      setMoneyError('The money view could not be loaded.');
    }
  };

  // Tagged payments CSV (GET /api/admin/money/export.csv): the
  // accounting export separating EduVistar/Morichcare money inside the
  // shared Paystack business, for the currently selected period.
  const downloadTaggedPaymentsCsv = async () => {
    try {
      const params = new URLSearchParams({ period: moneyPeriod });
      if (moneyPeriod === 'custom') {
        if (moneyFrom) params.set('from', moneyFrom);
        if (moneyTo) params.set('to', moneyTo);
      }
      const res = await fetch(`${API_BASE}/admin/money/export.csv?${params.toString()}`, { headers: getAuthHeaders() });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        if (expireSessionIfRejected(res.status, errData)) return;
        setMoneyError(errData.error || 'The payments CSV could not be exported.');
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `eduvistar-payments-${moneyPeriod}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (e) {
      console.warn('Failed to export tagged payments CSV:', e);
      setMoneyError('The payments CSV could not be exported.');
    }
  };

  // Auto-load on entering Money and on preset-period changes
  // (same inline-fetch shape as the announcement-count effect above;
  // the custom range loads only through its Apply button).
  useEffect(() => {
    if (activeSubSection !== 'money' || moneyPeriod === 'custom') return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`${API_BASE}/admin/money?period=${moneyPeriod}`, { headers: getAuthHeaders() });
        const data = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (res.ok) {
          setMoneyData(data);
          setMoneyError('');
        } else {
          if (expireSessionIfRejected(res.status, data)) return;
          setMoneyError(data.error || 'The money view could not be loaded.');
        }
      } catch {
        if (!cancelled) setMoneyError('The money view could not be loaded.');
      }
    })();
    return () => { cancelled = true; };
  }, [activeSubSection, moneyPeriod]);

  // Telemetry integrity: true whenever any feed behind the telemetry
  // strip could not be read truthfully — the /admin/stats response itself
  // reports degraded (some input collections unreadable on the server,
  // their figures null), or a stats/list request failed outright. The
  // sync indicator and the affected cards render "temporarily
  // unavailable — retrying" in that state instead of presenting partial
  // or empty data as synchronized truth (2 Dec 2026 admin-zeros fix).
  const [telemetryDegraded, setTelemetryDegraded] = useState(false);

  // Teachers View Modes: 'pipeline' (Vetting Applications) or 'directory' (All Registered Teachers)
  const [teacherViewMode, setTeacherViewMode] = useState('pipeline');
  const [pipelineFilter, setPipelineFilter] = useState('all'); // 'all' | 'pending' | 'sla' | 'revision' | 'id_exceptions' | 'all_apps'
  const [directorySearch, setDirectorySearch] = useState('');
  const [directoryFilter, setDirectoryFilter] = useState('all'); // 'all' | 'verified' | 'pending' | 'grade_a' | 'grade_b'

  useEffect(() => {
    const cost = parseFloat(refundCalcCost || 0);
    const d = parseFloat(refundCalcDeduct || 0);
    setRefundCalcResult(cost * (1 - d / 100));
  }, [refundCalcCost, refundCalcDeduct]);

  const fetchAdminData = async () => {
    let freshApps = null;
    // Tracks whether every telemetry feed was read truthfully this pass;
    // published to telemetryDegraded once stats + lists have reported.
    let degradedThisPass = false;
    try {
      const headers = getAuthHeaders();
      
      // 1. Fetch dynamic platform stats
      try {
        const statsRes = await fetch(`${API_BASE}/admin/stats`, { headers });
        if (statsRes.ok) {
          const statsData = await statsRes.json();
          setAdminStats(statsData);
          if (statsData.degraded) degradedThisPass = true;
        } else if (statsRes.status === 401 || statsRes.status === 403) {
          // Session rejection (expired/invalid token): hand over to
          // the shared expiry flow — App returns the admin to sign-in
          // with an explanation — and stop loading with a dead token.
          // Other 401/403s keep today's behaviour.
          const errData = await statsRes.json().catch(() => ({}));
          if (expireSessionIfRejected(statsRes.status, errData)) return;
          degradedThisPass = true;
        } else {
          degradedThisPass = true;
        }
      } catch (e) {
        degradedThisPass = true;
        console.warn("Failed to fetch admin stats:", e);
      }

      // 2. Fetch applications & teachers list
      let rawApps = [];
      let appsFetchOk = false;
      try {
        const appRes = await fetch(`${API_BASE}/admin/applications`, { headers });
        if (appRes.ok) {
          appsFetchOk = true;
          rawApps = await appRes.json();
        }
      } catch (e) {
        console.warn("Failed /admin/applications fetch:", e);
      }

      if (!rawApps || rawApps.length === 0) {
        try {
          const tRes = await fetch(`${API_BASE}/admin/teachers`, { headers });
          if (tRes.ok) {
            appsFetchOk = true;
            rawApps = await tRes.json();
          }
        } catch (e) {
          console.warn("Fallback to /admin/teachers failed:", e);
        }
      }
      // Both application feeds refusing (e.g. a 503 while the server's
      // collections are unreadable) means the pipeline figures cannot be
      // trusted this pass — an honestly empty pipeline leaves appsFetchOk
      // true via the successful empty response.
      if (!appsFetchOk) degradedThisPass = true;

      if (Array.isArray(rawApps) && rawApps.length > 0) {
        const mappedApps = rawApps.map(app => {
          const hoursElapsed = app.createdAt ? Math.max(1, Math.round((Date.now() - new Date(app.createdAt).getTime()) / (1000 * 60 * 60))) : 12;
          const isPending = app.status === 'pending_approval' || app.status === 'onboarding' || app.status === 'needs_revision' || app.status === 'info_requested';
          
          // ONE shared grade module — admin sees the same grade (and criteria)
          // that parents and the teacher see. No local re-derivation.
          const tier = getTeacherGrade(app).grade;

          return {
            ...app,
            uid: app.uid || app.id,
            id: app.id || app.uid,
            name: app.name || 'Verified Educator',
            username: app.username || '',
            location: app.location || 'Nigeria',
            whatsapp: app.whatsapp || '',
            linkedin: app.linkedin || '',
            email: app.email || '',
            subjects: Array.isArray(app.subjects) ? app.subjects : [],
            curricula: Array.isArray(app.curricula) ? app.curricula : (Array.isArray(app.curriculums) ? app.curriculums : []),
            languages: Array.isArray(app.languages) ? app.languages : ['English'],
            rate: app.rate || 350000,
            status: app.status || (app.verified ? 'verified' : 'pending_approval'),
            verified: !!(app.verified || app.status === 'verified' || app.status === 'active'),
            tier,
            badges: Array.isArray(app.badges) ? app.badges : [],
            videoUrl: resolveIntroVideoUrl(app),
            avatar: getTeacherAvatar(app.avatar, app.name),
            govId: app.govId || app.govIdUrl || '',
            govIdUrl: app.govIdUrl || app.govId || '',
            degree: app.degree || app.degreeUrl || '',
            degreeUrl: app.degreeUrl || app.degree || '',
            cvUrl: app.cvUrl || '',
            socialLinks: app.socialLinks || (app.linkedin ? { linkedin: app.linkedin } : {}),
            yearsExperience: app.yearsExperience || app.experience || '',
            rating: app.rating,
            reviewsCount: app.reviewsCount || 0,
            backgroundCheckVerified: app.backgroundCheckVerified === true,
            academyCompleted: app.academyCompleted === true,
            academyCompletedAt: app.academyCompletedAt || null,
            videoStandardMet: app.videoStandardMet === true,
            photoStandardMet: app.photoStandardMet === true,
            slaHoursElapsed: hoursElapsed,
            submittedTime: `${hoursElapsed}h ago`,
            bio: app.bio || ''
          };
        });
        setApplications(mappedApps);
        freshApps = mappedApps;
      }

      // Fetch registered parents
      try {
        const parentsRes = await fetch(`${API_BASE}/admin/parents`, { headers });
        if (parentsRes.ok) {
          const pData = await parentsRes.json();
          if (Array.isArray(pData)) {
            setParentsList(pData);
          }
        } else {
          degradedThisPass = true;
        }
      } catch (e) {
        degradedThisPass = true;
        console.warn("Failed /admin/parents fetch:", e);
      }

      // Stats + pipeline + parents have all reported: publish whether
      // this pass read everything truthfully.
      setTelemetryDegraded(degradedThisPass);

      // Fetch B2B Schools
        const schoolRes = await fetch(`${API_BASE}/admin/b2b-schools`, { headers });
        if (schoolRes.ok) {
          const rawSchools = await schoolRes.json();
          const mappedSchools = rawSchools.map(sch => ({
            id: sch.uid || sch.id,
            uid: sch.uid,
            name: sch.name,
            contact: sch.contact || 'Not provided',
            contractValue: sch.contractValue || 0,
            flatFee: sch.flatFee || 0,
            studentsCount: sch.registeredStudentsCount || 0,
            studentsLimit: sch.studentsLimit ?? null,
            teachersCount: sch.teachersCount || 0,
            assignedTeachers: sch.assignedTeachers || [],
            portalAccess: sch.status === 'active',
            renewalDate: sch.renewalDate || null,
            reporting: sch.reporting || null,
            apiKey: sch.apiKey,
            apiKeyStatus: sch.status
          }));
          setB2bSchools(mappedSchools);
        }

        // Fetch Admin Wallet
        const walletRes = await fetch(`${API_BASE}/admin/wallet`, { headers });
        if (walletRes.ok) {
          const w = await walletRes.json();
          setAdminWalletBalance(w.walletBalance);
        }

        // Fetch the Paystack available balance (what approvals draw
        // on — settles T+1 on business days, unlike platform escrow
        // releases). Null = could not be read; the queue renders that
        // honestly rather than a made-up figure.
        try {
          const balanceRes = await fetch(`${API_BASE}/admin/paystack-balance`, { headers });
          if (balanceRes.ok) {
            const b = await balanceRes.json();
            setPaystackAvailableMinor(typeof b.availableBalanceMinor === 'number' ? b.availableBalanceMinor : null);
          }
        } catch (e) {
          setPaystackAvailableMinor(null);
        }

        // Fetch Payout Requests
        const payoutsRes = await fetch(`${API_BASE}/admin/payouts`, { headers });
        if (payoutsRes.ok) {
          const rawPayouts = await payoutsRes.json();
          const mappedPayouts = rawPayouts.map(p => ({
            id: p.id,
            name: p.teacherName || p.teacherId,
            amount: p.amount,
            processor: p.payoutMethod || 'Wallet/Bank',
            // Stored truth only (7 Dec 2026): 'Paid' requires a
            // Paystack-verified successful transfer ON the record. An
            // 'approved' record without one is 'Unverified' — never
            // rendered as paid — and 'processing' is its own state
            // (it previously fell through to 'Paid').
            status: p.status === 'pending' ? 'Pending'
              : p.status === 'processing' ? 'Processing'
              : p.status === 'failed' ? 'Failed'
              : p.status === 'rejected' ? 'Rejected'
              : (p.status === 'approved' && p.transferStatus === 'success') ? 'Paid'
              : 'Unverified',
            date: new Date(p.requestedAt).toLocaleDateString(),
            bankDetails: p.bankDetails || null,
            error: p.errorDetails || null,
            transferStatus: p.transferStatus || null,
            transferReference: p.transferReference || null
          }));
          setPayouts(mappedPayouts);
        }

        // Fetch Disputes
        try {
          const disputesRes = await fetch(`${API_BASE}/admin/disputes`, { headers });
          if (disputesRes.ok) {
            const rawDisputes = await disputesRes.json();
            setDisputes(rawDisputes);
          }
        } catch (e) {
          setDisputes([]);
        }

        // Fetch Active 24h Escrow Holds
        try {
          const escrowRes = await fetch(`${API_BASE}/admin/escrow/active`, { headers });
          if (escrowRes.ok) {
            const rawEscrows = await escrowRes.json();
            setActiveEscrowHolds(rawEscrows);
          }
        } catch (e) {
          console.warn("Failed to fetch active escrow holds:", e);
        }
      } catch (err) {
        console.warn("Failed to fetch admin data from backend:", err);
      }
      return freshApps;
    };

    useEffect(() => {
      fetchAdminData();
      fetchPracticalQueue();
    }, [currentUser]);

  // Opening an application must show the record AS IT IS NOW, not the
  // snapshot this tab happened to load earlier: a teacher who submits
  // onboarding (documents, bio, video) while the admin dashboard sits
  // open would otherwise keep looking unsubmitted — documents "Missing",
  // the placeholder bio, no video — until a manual refresh. Select
  // instantly from what we have, then re-fetch and swap in the fresh
  // record when the vetting-relevant fields actually moved (an unchanged
  // record keeps the exact previous object, so re-clicking the selected
  // application behaves as before and never disturbs an open editor).
  const handleSelectApp = async (app) => {
    if (!app) return;
    setSelectedApp(app);
    const freshApps = await fetchAdminData();
    if (!Array.isArray(freshApps)) return;
    const fresh = freshApps.find(a => (a.uid || a.id) === (app.uid || app.id));
    if (!fresh) return;
    const vettingKeys = ['govIdUrl', 'govId', 'degreeUrl', 'degree', 'cvUrl', 'videoUrl', 'bio', 'status', 'verified'];
    setSelectedApp(prev => {
      if (!prev || (prev.uid || prev.id) !== (app.uid || app.id)) return prev;
      return vettingKeys.some(k => (prev[k] || '') !== (fresh[k] || '')) ? fresh : prev;
    });
  };

  const fetchEscrowHolds = async () => {
    try {
      const res = await fetch(`${API_BASE}/admin/escrow/active`, { headers: getAuthHeaders() });
      if (res.ok) {
        const data = await res.json();
        setActiveEscrowHolds(data);
      }
    } catch (err) {
      console.warn("Failed to fetch active escrow holds:", err);
    }
  };

  const handleTriggerEscrowCron = async () => {
    setIsRunningEscrowCron(true);
    try {
      const res = await fetch(`${API_BASE}/admin/escrow/auto-release`, {
        method: 'POST',
        headers: getAuthHeaders()
      });
      const data = await res.json();
      if (res.ok) {
        triggerToast(`✓ Escrow release cron executed: ${data.releasedCount} sessions auto-settled.`);
        fetchEscrowHolds();
        fetchAdminData();
      } else {
        triggerToast(`Error running escrow cron: ${data.error}`);
      }
    } catch (err) {
      console.error("Escrow cron error:", err);
      triggerToast("Network error running escrow cron. Please check server connection.");
    } finally {
      setIsRunningEscrowCron(false);
    }
  };

  const handleEarlyEscrowRelease = async (sessionId) => {
    try {
      // Admin settlement endpoint (NOT the parent approve-escrow
      // route, which refuses non-parents): settles this one cooling
      // session now through the same release the 24h cron runs.
      const res = await fetch(`${API_BASE}/admin/sessions/${sessionId}/release-early`, {
        method: 'POST',
        headers: getAuthHeaders()
      });
      const data = await res.json();
      if (res.ok) {
        triggerToast(data.alreadySettled
          ? `Escrow was already settled for session ${sessionId}`
          : `✓ Escrow settled early for session ${sessionId} — payout is now in the tutor's available balance.`);
        fetchEscrowHolds();
        fetchAdminData();
      } else {
        triggerToast(`Error: ${data.error || 'Failed to release'}`);
      }
    } catch (err) {
      console.error("Early release error:", err);
      triggerToast("Network error releasing escrow. Please retry.");
    }
  };

  const handleExecuteDirectTransfer = async (payout) => {
    setTransferringPayoutId(payout.id);
    try {
      const res = await fetch(`${API_BASE}/admin/payouts/${payout.id}/respond`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ action: 'approve' })
      });
      const data = await res.json();
      // Announce ONLY the server's verified outcome (7 Dec 2026): the
      // old handler toasted "successfully disbursed" for ANY 200 and
      // stamped the row Paid/success locally — that is how a payout
      // Paystack never ran was presented as paid. 'approved' from the
      // server now means Paystack-verified 'success'; 'processing'
      // means accepted-but-unconfirmed; anything else is a failure.
      if (res.ok && data.status === 'approved') {
        triggerToast(`✓ Payout of ₦${(payout.amount/100).toLocaleString()} successfully disbursed via Paystack Transfer!`);
      } else if (res.ok && data.status === 'processing') {
        triggerToast(`Payout of ₦${(payout.amount/100).toLocaleString()} is PROCESSING at Paystack — not yet confirmed sent. Re-check it from the queue to settle.`);
      } else {
        triggerToast(`Transfer failed: ${data.error || 'Server error'}`);
      }
      if (res.ok) fetchAdminData();
    } catch (err) {
      console.error("Transfer execution error:", err);
      triggerToast("Network error executing transfer. Please verify server status.");
    } finally {
      setTransferringPayoutId(null);
    }
  };

  // Re-check a PROCESSING payout against Paystack's final state
  // (POST /api/admin/payouts/:id/recheck): success settles it as paid,
  // failure refunds the teacher's wallet, still-in-flight leaves it
  // processing. The toast reports the server's settled outcome.
  const handleRecheckPayout = async (payout) => {
    setRecheckingPayoutId(payout.id);
    try {
      const res = await fetch(`${API_BASE}/admin/payouts/${payout.id}/recheck`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({})
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.status === 'approved') {
        triggerToast(`✓ Payout of ₦${(payout.amount/100).toLocaleString()} confirmed at Paystack — settled as paid.`);
      } else if (res.ok && data.status === 'failed') {
        triggerToast(`Transfer did not complete — the amount was refunded to the teacher's wallet.`);
      } else if (res.ok && data.status === 'processing') {
        triggerToast(`Still processing at Paystack (status: ${data.transferStatus || 'pending'}). Nothing settled yet.`);
      } else {
        triggerToast(`Re-check failed: ${data.error || 'Server error'}`);
      }
      if (res.ok) fetchAdminData();
    } catch (err) {
      console.error("Payout recheck error:", err);
      triggerToast("Network error re-checking the transfer. Nothing was changed.");
    } finally {
      setRecheckingPayoutId(null);
    }
  };

  const handleResolveDispute = async (disputeId, action, notes) => {
    try {
      const res = await fetch(`${API_BASE}/disputes/resolve`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          disputeId,
          action,
          resolutionNotes: notes || disputeResolutionNotes[disputeId] || 'Admin dispute resolution action'
        })
      });
      const data = await res.json();
      if (res.ok) {
        triggerToast(`✓ ${data.message}`);
        setDisputes(prev => prev.map(d => d.id === disputeId ? { ...d, status: action.includes('Parent') ? 'Resolved - Refunded' : (action.includes('50/50') ? 'Resolved - Split 50/50' : 'Resolved - Paid to Teacher') } : d));
      } else {
        triggerToast(`Error: ${data.error}`);
      }
    } catch (err) {
      console.error(err);
      triggerToast("Network error resolving dispute. Action was not saved.");
    }
  };


  // GDPR compliance panel

  // Credential document viewer modal

  // Dispute resolution notes map
  const [disputeResolutionNotes, setDisputeResolutionNotes] = useState({});

  // Payout queue filters
  const [payoutFilterProcessor, setPayoutFilterProcessor] = useState('All');
  const [payoutFilterStatus, setPayoutFilterStatus] = useState('All');
  const [payoutFilterAmount, setPayoutFilterAmount] = useState('All');

  // Review moderation - flagged mass reviewer list

  // Feedback Toasts
  const [toastMessage, setToastMessage] = useState('');
  const triggerToast = (msg) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(''), 4000);
  };

  // Vetting & Tier Decision Flow logic
  // Public visibility toggle (Emmanuel, 9 Dec 2026): hide is a manual
  // VETO over the automatic display rule (derived Grade B/A + approved);
  // show removes only the veto — it never forces an incomplete or
  // unapproved teacher into public view. The endpoint answers with the
  // effective public state, and the card re-renders from local state.
  const handleToggleVisibility = async (teacher) => {
    const teacherId = teacher.uid || teacher.id;
    const nextHidden = teacher.hiddenByAdmin !== true;
    try {
      const res = await fetch(`${API_BASE}/admin/teachers/${teacherId}/visibility`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ hidden: nextHidden })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        triggerToast(`Failed: ${data.error || 'Could not update visibility'}`);
        return;
      }
      setApplications(prev => prev.map(a => (
        (a.uid === teacherId || a.id === teacherId)
          ? { ...a, hiddenByAdmin: data.hiddenByAdmin === true }
          : a
      )));
      triggerToast(data.hiddenByAdmin
        ? `${teacher.name} is now hidden from parents.`
        : `${teacher.name} is back under the automatic display rule.`);
    } catch (err) {
      console.error('Visibility toggle error:', err);
      triggerToast('Could not update visibility — please try again.');
    }
  };

  // Admin moderation (Emmanuel, 13 Dec 2026): remove any teacher
  // detail below standard, with reason. Stage reopens incomplete.
  const handleModerate = async () => {
    if (!moderateTeacher || moderateReason.trim().length < 5) {
      triggerToast('Give a reason (at least 5 characters) — the teacher is told why.');
      return;
    }
    const teacherId = moderateTeacher.uid || moderateTeacher.id;
    try {
      const res = await fetch(`${API_BASE}/admin/teachers/${teacherId}/moderate`, {
        method: 'POST', headers: getAuthHeaders(),
        body: JSON.stringify({ field: moderateField, reason: moderateReason.trim() })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { triggerToast(`Failed: ${data.error || 'Could not remove detail'}`); return; }
      if (data.teacher) setApplications(prev => prev.map(a => ((a.uid === teacherId || a.id === teacherId) ? { ...a, ...data.teacher } : a)));
      triggerToast(`${data.label} removed from ${moderateTeacher.name}. Teacher notified${data.emailSent ? ' by email' : ''}; application stage reopened.`);
      setModerateTeacher(null); setModerateReason('');
    } catch { triggerToast('Could not remove detail — please try again.'); }
  };

  const handleRespond = async (teacherUid, action, notes = '') => {
    if (action === 'Reject' && !notes) {
      setShowRejectModal(true);
      return;
    }
    
    setLoading(true);
    try {
      const response = await fetch(`${API_BASE}/admin/applications/respond`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ teacherUid, action, reason: notes || rejectReason })
      });

      if (!response.ok) {
        const errData = await response.json().catch(() => ({}));
        triggerToast(`Failed: ${errData.error || 'Server rejected decision'}`);
        return;
      }

      const isApproved = ['Approve', 'ApproveGradeA', 'ApproveGradeB', 'ApproveFreemium', 'Activate'].includes(action);
      const newStatus = isApproved ? 'verified' : (action === 'Reject' || action === 'Suspend' ? 'rejected' : 'needs_revision');
      // Grades are DERIVED, never decided (5 Dec 2026): every approval
      // action is the same plain approval — the grade follows from the
      // application + Academy facts on the record.
      // ReinstateBookings touches ONLY the no-show pause — the
      // teacher's status and verification are not decisions here.
      const isReinstateBookings = action === 'ReinstateBookings';

      setApplications(prev => prev.map(a => {
        if (a.uid === teacherUid || a.id === teacherUid) {
          if (isReinstateBookings) return { ...a, bookingsPaused: false };
          return {
            ...a,
            status: newStatus,
            verified: isApproved
          };
        }
        return a;
      }));

      if (selectedApp && (selectedApp.uid === teacherUid || selectedApp.id === teacherUid)) {
        setSelectedApp(prev => (isReinstateBookings
          ? { ...prev, bookingsPaused: false }
          : {
            ...prev,
            status: newStatus,
            verified: isApproved
          }));
      }

      const actionLabels = {
        ApproveGradeA: "Application Approved ✓",
        ApproveGradeB: "Application Approved ✓",
        ApproveFreemium: "Application Approved ✓",
        Approve: "Application Approved ✓",
        RequestRevisions: "Requested Credential Revisions 🔄",
        Reject: "Application Declined ❌",
        Suspend: "Educator Profile Suspended ⏸️",
        Activate: "Educator Profile Reactivated ✓",
        ReinstateBookings: "Bookings Reinstated — teacher can be booked again ✓"
      };

      triggerToast(actionLabels[action] || `Action '${action}' applied.`);
      
      // Refresh dynamic metrics
      fetch(`${API_BASE}/admin/stats`, { headers: getAuthHeaders() })
        .then(r => (r.ok ? r.json() : null))
        .then(s => { if (s) setAdminStats(s); })
        .catch(() => {});
    } catch (err) {
      console.warn("Failed to apply decision:", err);
      triggerToast("Network error applying decision. Action was not saved.");
    } finally {
      setLoading(false);
    }
  };

  const handleRequestMoreInfo = (teacherUid) => {
    const reason = prompt("Enter what the candidate still needs to complete in their application:", "Please complete the outstanding sections of your application — check your progress bar for what is missing.");
    if (!reason) return;
    handleRespond(teacherUid, 'RequestRevisions', reason);
  };

  const handleConfirmReject = async () => {
    if (!selectedApp) return;
    await handleRespond(selectedApp.uid, 'Reject', rejectReason);
    setShowRejectModal(false);
  };

  const handleAdminWithdraw = async (e) => {
    e.preventDefault();
    const rawVal = adminWithdrawAmount;
    const amountNum = parseFloat(rawVal || 0);
    if (isNaN(amountNum) || amountNum <= 0) {
      setAdminPayoutMessage('Please enter a valid amount.');
      return;
    }

    // Convert amount input to NGN minor units (stored in adminWalletBalance)
    let amountNgnMinor = Math.round(amountNum * 100);
    if (selectedCurrency !== 'NGN') {
      const exchangeRates = {
        NGN_USD: 0.00125,
        NGN_GBP: 0.001,
        NGN_EUR: 0.00116,
        NGN_GHS: 0.0143,
        NGN_CAD: 0.00172
      };
      const rateKey = `NGN_${selectedCurrency}`;
      const rate = exchangeRates[rateKey] || 1;
      amountNgnMinor = Math.round((amountNum * 100) / rate);
    }

    if (adminWalletBalance < amountNgnMinor) {
      setAdminPayoutMessage('Insufficient commission balance.');
      return;
    }

    setIsRequestingAdminPayout(true);
    setAdminPayoutMessage('');

    try {
      const response = await fetch(`${API_BASE}/payout/request`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          amount: amountNgnMinor,
          payoutMethod: adminPayoutMethod,
          bankDetails: adminPayoutMethod === 'Paystack Bank Account' ? {
            accountNumber: adminAccountNumber,
            accountName: adminAccountName,
            bankCode: adminSelectedBankCode,
            bankName: adminSelectedBankName
          } : null
        })
      });
      const data = await response.json();
      if (response.ok) {
        setAdminPayoutMessage(`✓ Payout requested successfully!`);
        setAdminWalletBalance(prev => prev - amountNgnMinor);
        setAdminWithdrawAmount('');
        // Refresh dashboard data
        const payoutsRes = await fetch(`${API_BASE}/admin/payouts`, { headers: getAuthHeaders() });
        if (payoutsRes.ok) {
          const rawPayouts = await payoutsRes.json();
           const mappedPayouts = rawPayouts.map(p => ({
            id: p.id,
            name: p.teacherName || p.teacherId,
            amount: p.amount,
            processor: p.payoutMethod || 'Wallet/Bank',
            // Stored truth only (7 Dec 2026): 'Paid' requires a
            // Paystack-verified successful transfer ON the record. An
            // 'approved' record without one is 'Unverified' — never
            // rendered as paid — and 'processing' is its own state
            // (it previously fell through to 'Paid').
            status: p.status === 'pending' ? 'Pending'
              : p.status === 'processing' ? 'Processing'
              : p.status === 'failed' ? 'Failed'
              : p.status === 'rejected' ? 'Rejected'
              : (p.status === 'approved' && p.transferStatus === 'success') ? 'Paid'
              : 'Unverified',
            date: new Date(p.requestedAt).toLocaleDateString(),
            bankDetails: p.bankDetails || null,
            error: p.errorDetails || null,
            transferStatus: p.transferStatus || null,
            transferReference: p.transferReference || null
          }));
          setPayouts(mappedPayouts);
        }
      } else {
        setAdminPayoutMessage(data.error || 'Failed to request payout.');
      }
    } catch (err) {
      console.error('Error requesting admin payout:', err);
      setAdminPayoutMessage('Network error — the withdrawal request did not reach the server. Nothing was submitted; please try again.');
    } finally {
      setIsRequestingAdminPayout(false);
      setTimeout(() => setAdminPayoutMessage(''), 5000);
    }
  };

  // Bulk Approve is WIRED (Phase 3): it loops the existing per-payout
  // respond endpoint — POST /api/admin/payouts/:id/respond, action
  // 'approve' — for every payout still 'Pending' client-side (the only
  // status the endpoint accepts; already-settled rows — Paid,
  // Processing, Unverified — are not pending and would 400). Per-item
  // results are surfaced, then the queue resyncs from the server. No
  // new endpoint. (An item counted "approved" here means the endpoint
  // accepted it; a transfer that settles as processing resyncs into
  // the queue as Processing, never as Paid.)
  const handleBulkApprovePayouts = async () => {
    const pending = payouts.filter(p => p.status === 'Pending');
    if (pending.length === 0) {
      triggerToast('No pending payouts to approve.');
      return;
    }
    setBulkApproving(true);
    let approved = 0;
    const failures = [];
    for (const p of pending) {
      try {
        const response = await fetch(`${API_BASE}/admin/payouts/${p.id}/respond`, {
          method: 'POST',
          headers: getAuthHeaders(),
          body: JSON.stringify({ action: 'approve' })
        });
        if (response.ok) approved += 1;
        else failures.push(p.name || p.id);
      } catch (err) {
        failures.push(p.name || p.id);
      }
    }
    setBulkApproving(false);
    triggerToast(failures.length === 0
      ? `Bulk approve complete: ${approved} payout${approved === 1 ? '' : 's'} approved.`
      : `Bulk approve: ${approved} approved, ${failures.length} failed (${failures.join(', ')}). Failed payouts are unchanged — see the queue.`);
    fetchAdminData();
  };

  const handlePayoutAction = async (payoutId, action) => {
    try {
      const response = await fetch(`${API_BASE}/admin/payouts/${payoutId}/respond`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ action: (action === 'Paid' || action === 'Scheduled') ? 'approve' : 'reject' })
      });
      const data = await response.json().catch(() => ({}));
      if (response.ok) {
        // Announce the SERVER's settled outcome, not the clicked
        // label (7 Dec 2026): an approval can settle as 'processing',
        // and the queue resyncs from stored truth either way.
        if (data.status === 'processing') {
          triggerToast(`Payout ${payoutId} is processing at Paystack — not yet confirmed sent.`);
        } else {
          triggerToast(`Payout ${payoutId} updated to: ${data.status || action}`);
        }
        fetchAdminData();
      } else {
        triggerToast(data.error || `Failed to process payout ${payoutId}.`);
      }
    } catch (err) {
      console.warn("Failed to process payout:", err);
      triggerToast(`Network error processing payout ${payoutId}. Action was not saved.`);
    }
  };



  const handleAddB2bSchool = async (e) => {
    e.preventDefault();
    if (!newSchoolName || !newSchoolContact) return;
    try {
      const response = await fetch(`${API_BASE}/admin/b2b-schools/create`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ name: newSchoolName })
      });
      if (response.ok) {
        const createdSchool = await response.json();
        const newSchool = {
          id: createdSchool.uid || createdSchool.id,
          uid: createdSchool.uid,
          name: createdSchool.name,
          contact: newSchoolContact,
          contractValue: parseInt(newSchoolContract || 0) * 100,
          flatFee: parseInt(newSchoolFee || 0) * 100,
          studentsCount: createdSchool.registeredStudentsCount || 0,
          studentsLimit: parseInt(newSchoolStudentsLimit || 100),
          teachersCount: newSchoolTeachersList.split(',').length,
          assignedTeachers: newSchoolTeachersList.split(',').map(s => s.trim()),
          portalAccess: createdSchool.status === 'active',
          renewalDate: createdSchool.renewalDate || null,
          reporting: { totalSessions: 0, subjectsUsed: [], avgProgress: 'N/A' },
          apiKey: createdSchool.apiKey,
          apiKeyStatus: createdSchool.status
        };
        setB2bSchools(prev => [...prev, newSchool]);
        setNewSchoolName('');
        setNewSchoolContact('');
        setNewSchoolContract('');
        setNewSchoolFee('');
        triggerToast(`B2B Partnership created for ${newSchoolName}!`);
      } else {
        const err = await response.json();
        triggerToast(`Error: ${err.error || 'Failed to create school'}`);
      }
    } catch (err) {
      console.warn("Failed to create B2B school:", err);
      triggerToast("Network error during B2B school creation.");
    }
  };


  const handleRevokeApiKey = async (schoolId) => {
    const sch = b2bSchools.find(s => s.id === schoolId || s.uid === schoolId);
    if (!sch) return;
    try {
      const response = await fetch(`${API_BASE}/admin/b2b-schools/revoke`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ id: sch.uid || sch.id })
      });
      if (response.ok) {
        setB2bSchools(prev => prev.map(s => {
          if (s.id === schoolId || s.uid === schoolId) {
            return {
              ...s,
              apiKeyStatus: 'revoked',
              portalAccess: false
            };
          }
          return s;
        }));
        triggerToast(`API Key revoked for ${sch?.name}!`);
      } else {
        const err = await response.json();
        triggerToast(`Error: ${err.error || 'Failed to revoke API key'}`);
      }
    } catch (err) {
      console.warn("Failed to revoke API key:", err);
      triggerToast("Network error during API key revocation.");
    }
  };



  const pendingApps = applications.filter(a => a.status === 'pending_approval' || a.status === 'onboarding');
  const infoRequestedApps = applications.filter(a => a.status === 'info_requested' || a.status === 'needs_revision');

  // Admin simplification: the action queues behind the status strip and
  // the Overview landing. Every count derives from the same feeds the
  // queues themselves render — no second source of truth, no constants.
  const idExceptionApps = applications.filter(a => hasVerificationException(a));
  const pendingPayouts = payouts.filter(p => p.status === 'Pending');
  const failedPayouts = payouts.filter(p => p.status === 'Failed');
  const openDisputes = disputes.filter(d => d.status === 'Pending' || d.status === 'Open');
  const unassignedRequests = tutorRequests.filter(r => (!r.assignedTeacherId || r.matchApprovalStatus === 'Awaiting Approval') && r.status !== 'Closed' && r.status !== 'Matched' && r.status !== 'Declined');
  // Landing completions (gap audit A1/A2): the combined backlog above
  // mixes two different operator actions — split them for the queue
  // surfaces. "Awaiting your match decision" (a tutor is proposed and
  // only the admin's Approve/Disapprove is outstanding) is disjoint
  // from "nobody assigned yet"; together they sum to the combined
  // count the Requests tab label keeps using.
  const matchApprovalRequests = tutorRequests.filter(r => r.matchApprovalStatus === 'Awaiting Approval' && r.status !== 'Closed' && r.status !== 'Matched' && r.status !== 'Declined');
  const unassignedOnlyRequests = tutorRequests.filter(r => !r.assignedTeacherId && r.matchApprovalStatus !== 'Awaiting Approval' && r.status !== 'Closed' && r.status !== 'Matched' && r.status !== 'Declined');
  const overdueOnlyRequests = unassignedOnlyRequests.filter(r => requestAge(r).overdue);
  // The ₦ actually waiting on the payout decision (A2): summed from
  // the same payouts feed the queue renders — count alone hid the size.
  const pendingPayoutsTotal = pendingPayouts.reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
  const oldestWaitLabel = (timestamps) => {
    const valid = timestamps.map(t => new Date(t).getTime()).filter(Number.isFinite);
    if (valid.length === 0) return null;
    const ms = Date.now() - Math.min(...valid);
    if (ms < 3600000) return `oldest ${Math.max(1, Math.floor(ms / 60000))}m`;
    if (ms < 86400000) return `oldest ${Math.floor(ms / 3600000)}h ${Math.floor((ms % 3600000) / 60000)}m`;
    return `oldest ${Math.floor(ms / 86400000)}d ${Math.floor((ms % 86400000) / 3600000)}h`;
  };
  // Age rendering for server-computed durations (the pulse's stuck
  // sign-off ages arrive as milliseconds, not timestamps).
  const ageLabel = (ms) => {
    if (ms == null || !Number.isFinite(ms)) return null;
    if (ms < 3600000) return `${Math.max(1, Math.floor(ms / 60000))}m`;
    if (ms < 86400000) return `${Math.floor(ms / 3600000)}h ${Math.floor((ms % 3600000) / 60000)}m`;
    return `${Math.floor(ms / 86400000)}d ${Math.floor((ms % 86400000) / 3600000)}h`;
  };
  const goToQueue = (destination, apply) => {
    if (apply) apply();
    setActiveSubSection(destination);
  };
  // System health line (gap audit A6): the backend's display name and
  // the escrow cron's last recorded run, from /api/admin/stats
  // `systemHealth`. A null record is stated plainly ("no run recorded
  // yet") — the line never guesses a run into existence.
  const backendLabels = { mongodb: 'MongoDB', firestore: 'Firestore', json: 'Local JSON file' };
  const healthCron = adminStats?.systemHealth?.escrowCron;
  const healthCronLabel = adminStats?.unavailableCollections?.includes('cron_runs')
    ? 'status temporarily unavailable'
    : !healthCron
      ? 'no run recorded yet'
      : healthCron.status === 'failed'
        ? `last run failed (${new Date(healthCron.lastRunAt).toLocaleString()})`
        : `last ran ${new Date(healthCron.lastRunAt).toLocaleString()}${healthCron.source === 'manual' ? ' (manual trigger)' : ''}, released ${healthCron.releasedCount ?? 0}`;

  // Admin simplification Phase 2: ONE teachers list with a status
  // filter. The working queues (pending / revision / ID exceptions)
  // render the pipeline list + dossier; Approved and All render the
  // directory grid. The status filter is the single source of truth —
  // the old pipeline/directory switch and the third registry view of
  // the same records are gone.
  const showTeacherQueue = (filter) => {
    setTeacherStatusFilter(filter);
    if (filter === 'approved' || filter === 'all') {
      setTeacherViewMode('directory');
      setDirectoryFilter('all');
    } else {
      setTeacherViewMode('pipeline');
      setPipelineFilter(filter === 'pending' ? 'all' : filter);
    }
  };

  return (
    <section id="dashboard" className="py-24 px-6 md:px-16 lg:px-24 bg-concept-mist max-w-7xl mx-auto border-t border-concept-deep/10">

      {/* Role banner: state plainly which dashboard this session is viewing */}
      <div className="mb-8 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl bg-concept-deep px-4 py-3 shadow-sm">
        <span className="font-mono text-[11px] font-bold uppercase tracking-widest text-concept-mist">
          Logged in as:
        </span>
        <span className="rounded-full bg-concept-green px-2.5 py-0.5 font-mono text-[11px] font-bold uppercase tracking-widest text-white">
          Admin
        </span>
        {(currentUser?.displayName || currentUser?.email) && (
          <span className="font-sans text-[11px] text-concept-mist/80">
            {currentUser?.displayName || ''}{currentUser?.displayName && currentUser?.email ? ' · ' : ''}{currentUser?.email || ''}
          </span>
        )}
      </div>

      {/* Toast Alert */}
      {toastMessage && (
        <div className="fixed bottom-6 right-6 z-50 bg-concept-deep border border-concept-mist/20 text-concept-mist py-4 px-6 rounded-2xl shadow-2xl animate-fade-in flex items-center gap-3">
          <CheckCircle2 className="w-5 h-5 text-concept-gold animate-bounce" />
          <span className="font-mono text-xs font-bold uppercase tracking-wider">{toastMessage}</span>
        </div>
      )}

      {/* Header Suite */}
      <div className="flex flex-col xl:flex-row justify-between items-start xl:items-center gap-6 mb-12 border-b border-concept-deep/10 pb-8">
        <div>
          {onBack && (
            <button 
              onClick={onBack}
              className="mb-4 hidden lg:inline-flex items-center gap-1.5 font-sans font-bold text-[10px] uppercase tracking-wider text-concept-deep bg-concept-green/5 hover:bg-concept-deep/10 px-3.5 py-1.5 rounded-full border border-concept-deep/10 transition-colors"
            >
              ← Back to Home
            </button>
          )}
          <h2 className="font-heading font-bold text-3xl text-concept-deep">Admin Control Room</h2>
          <p className="font-sans text-xs text-concept-ink/70 mt-1">
            What needs you first — then the money, the people, the requests, and the tools.
          </p>
        </div>

        {/* Global Tab Switcher (ScrollSliderRow: slider shows when
            more tabs remain beyond the edge — Emmanuel, 5 Dec 2026) */}
        <ScrollSliderRow className="max-w-full" rowClassName="flex overflow-x-auto md:flex-wrap whitespace-nowrap bg-concept-green/5 border border-concept-deep/10 rounded-3xl p-1.5 gap-1 scrollbar-none">
          {[
            { id: 'overview', label: 'Overview' },
            { id: 'money', label: 'Money' },
            { id: 'people', label: 'People' },
            { id: 'requests', label: `Requests${unassignedRequests.length ? ` (${unassignedRequests.length} unassigned)` : ''}` },
            { id: 'tools', label: 'Tools' }
          ].map(tab => (
            <button
              key={tab.id}
              onClick={() => setActiveSubSection(tab.id)}
              className={`min-h-[44px] py-2 px-5 rounded-full font-heading font-bold text-[11px] uppercase tracking-wider shrink-0 transition-all duration-300 ${
                activeSubSection === tab.id
                  ? 'bg-concept-green text-white shadow-md'
                  : 'text-concept-deep hover:bg-concept-deep/5'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </ScrollSliderRow>
      </div>

      {/* MASTER DYNAMIC PLATFORM HEALTH METRICS STRIP (Synchronized with GET /api/admin/stats & Cloud Firestore) */}
      <div className="mb-10 space-y-3">
        <div className="flex justify-between items-center px-1">
          <div className="flex items-center gap-2">
            <span className={`inline-block w-2.5 h-2.5 rounded-full animate-pulse ${telemetryDegraded ? 'bg-amber-500' : 'bg-emerald-500'}`} />
            <span className="font-mono text-[9px] uppercase tracking-widest text-concept-ink/70 font-bold">
              PLATFORM STATUS — ACTION QUEUES
            </span>
          </div>
          <div className="flex items-center gap-2">
            {/* The sync claim is earned, not decorative: it renders only
                when the last fetch pass read every feed truthfully. */}
            <span className={`font-mono text-[9px] hidden sm:inline ${telemetryDegraded ? 'text-amber-600 font-bold' : 'text-concept-ink/40'}`}>
              {telemetryDegraded
                ? 'Some data temporarily unavailable — retrying'
                : adminStats
                  ? 'Live Cloud Data Synchronized'
                  : 'Connecting to live data…'}
            </span>
            <button
              onClick={fetchAdminData}
              className="font-mono text-[9px] uppercase tracking-wider text-concept-deep hover:text-concept-green font-bold flex items-center gap-1.5 bg-concept-green/5 hover:bg-concept-deep/10 px-3 py-1 max-sm:min-h-[44px] rounded-full border border-concept-deep/10 transition-colors"
              title="Refresh telemetry metrics from server"
            >
              <RefreshCw className="w-3 h-3" /> Sync Live Stats
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3.5">
          {/* Status strip (admin simplification, 3 Dec 2026): the
              action queues, each one tap from its queue. Every count is
              derived above from the same feeds the queues render. Six
              cards since 4 Dec 2026 (gap audit A1): match approvals —
              a decision only the admin can make — stand as their own
              queue instead of hiding inside Requests Unassigned. */}
          <button
            type="button"
            onClick={() => goToQueue('people', () => { setPeopleTab('teachers'); showTeacherQueue('pending'); })}
            className="min-h-[44px] bg-white border border-concept-deep/10 rounded-3xl p-4 shadow-sm text-left hover:border-concept-green/40 hover:shadow-md transition-all"
          >
            <span className="font-mono text-[9px] uppercase tracking-wider text-concept-ink/50 block">Vetting Waiting</span>
            <span className="font-heading font-extrabold text-2xl text-concept-deep block mt-1">{pendingApps.length}</span>
            <span className="font-mono text-[8px] text-concept-ink/50 block mt-1">{oldestWaitLabel(pendingApps.map(a => a.createdAt)) || 'Queue cleared'}</span>
          </button>
          <button
            type="button"
            onClick={() => goToQueue('people', () => setPeopleTab('teachers'))}
            className="min-h-[44px] bg-white border border-concept-deep/10 rounded-3xl p-4 shadow-sm text-left hover:border-concept-green/40 hover:shadow-md transition-all"
          >
            <span className="font-mono text-[9px] uppercase tracking-wider text-concept-ink/50 block">Practicals to Mark</span>
            <span className="font-heading font-extrabold text-2xl text-concept-deep block mt-1">{practicalQueue.length}</span>
            <span className="font-mono text-[8px] text-concept-ink/50 block mt-1">{oldestWaitLabel(practicalQueue.map(i => i.submittedAt)) || 'Queue cleared'}</span>
          </button>
          <button
            type="button"
            onClick={() => goToQueue('money', () => setMoneyTab('finance'))}
            className="min-h-[44px] bg-white border border-concept-deep/10 rounded-3xl p-4 shadow-sm text-left hover:border-concept-green/40 hover:shadow-md transition-all"
          >
            <span className="font-mono text-[9px] uppercase tracking-wider text-concept-ink/50 block">Payouts Waiting</span>
            <span className="font-heading font-extrabold text-2xl text-concept-deep block mt-1">{pendingPayouts.length}</span>
            {failedPayouts.length > 0 ? (
              <span className="font-mono text-[8px] text-rose-600 font-bold block mt-1">{failedPayouts.length} failed — action required</span>
            ) : pendingPayouts.length > 0 ? (
              <span className="font-mono text-[8px] text-concept-ink/50 block mt-1">{formatCurrency(convertMinor(pendingPayoutsTotal, selectedCurrency), selectedCurrency)} waiting · {oldestWaitLabel(pendingPayouts.map(p => p.date)) || ''}</span>
            ) : (
              <span className="font-mono text-[8px] text-concept-ink/50 block mt-1">Queue cleared</span>
            )}
          </button>
          <button
            type="button"
            onClick={() => goToQueue('money', () => setMoneyTab('disputes'))}
            className="min-h-[44px] bg-white border border-concept-deep/10 rounded-3xl p-4 shadow-sm text-left hover:border-concept-green/40 hover:shadow-md transition-all"
          >
            <span className="font-mono text-[9px] uppercase tracking-wider text-concept-ink/50 block">Disputes Open</span>
            <span className="font-heading font-extrabold text-2xl text-concept-deep block mt-1">{openDisputes.length}</span>
            <span className="font-mono text-[8px] text-concept-ink/50 block mt-1">{oldestWaitLabel(openDisputes.map(d => d.createdAt || d.reportedAt)) || 'Queue cleared'}</span>
          </button>
          <button
            type="button"
            onClick={() => goToQueue('requests')}
            className="min-h-[44px] bg-white border border-concept-deep/10 rounded-3xl p-4 shadow-sm text-left hover:border-concept-green/40 hover:shadow-md transition-all"
          >
            <span className="font-mono text-[9px] uppercase tracking-wider text-concept-ink/50 block">Requests Unassigned</span>
            <span className="font-heading font-extrabold text-2xl text-concept-deep block mt-1">{unassignedOnlyRequests.length}</span>
            {overdueOnlyRequests.length > 0 ? (
              <span className="font-mono text-[8px] text-rose-600 font-bold block mt-1">{overdueOnlyRequests.length} overdue &gt;4h</span>
            ) : (
              <span className="font-mono text-[8px] text-concept-ink/50 block mt-1">{oldestWaitLabel(unassignedOnlyRequests.map(r => r.submittedAt || r.createdAt)) || 'Queue cleared'}</span>
            )}
          </button>
          <button
            type="button"
            onClick={() => goToQueue('requests')}
            className="min-h-[44px] bg-white border border-concept-deep/10 rounded-3xl p-4 shadow-sm text-left hover:border-concept-green/40 hover:shadow-md transition-all"
          >
            <span className="font-mono text-[9px] uppercase tracking-wider text-concept-ink/50 block">Match Approvals</span>
            <span className="font-heading font-extrabold text-2xl text-concept-deep block mt-1">{matchApprovalRequests.length}</span>
            <span className="font-mono text-[8px] text-concept-ink/50 block mt-1">{matchApprovalRequests.length > 0 ? (oldestWaitLabel(matchApprovalRequests.map(r => r.submittedAt || r.createdAt)) || 'Awaiting your decision') : 'Queue cleared'}</span>
          </button>
        </div>

        {/* System health (gap audit A6): one line — which database is
            actually live, and when the escrow-release cron last ran
            (or that no run has ever been recorded). */}
        <div className="px-1">
          <span className="font-mono text-[9px] uppercase tracking-wider text-concept-ink/50">
            {adminStats?.systemHealth
              ? <>System — Database: <b className="text-concept-ink/70">{backendLabels[adminStats.systemHealth.backend] || adminStats.systemHealth.backend}</b> · Escrow-release cron: {healthCronLabel}</>
              : 'System — status connecting…'}
          </span>
        </div>
      </div>

      {/* Sub-view switchers (admin simplification): each destination
          with more than one view gets one standard pill row. */}
      {activeSubSection === 'money' && (
        <div className="flex flex-wrap gap-2 mb-8">
          {[
            { id: 'finance', label: 'Finance' },
            { id: 'disputes', label: `Disputes${openDisputes.length ? ` (${openDisputes.length} open)` : ''}` },
            { id: 'reconcile', label: 'Reconciliation' }
          ].map(tab => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setMoneyTab(tab.id)}
              className={`min-h-[44px] py-2 px-5 rounded-full font-heading font-bold text-[11px] uppercase tracking-wider transition-all ${moneyTab === tab.id ? 'bg-concept-green text-white shadow-md' : 'bg-white text-concept-deep border border-concept-deep/15 hover:border-concept-green/40'}`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      )}
      {activeSubSection === 'people' && (
        <div className="flex flex-wrap gap-2 mb-8">
          {[
            { id: 'teachers', label: 'Teachers' },
            { id: 'parents', label: 'Parents' },
            { id: 'teacher-waitlist', label: `Teacher Waitlist (${teacherWaitlist.length})` },
            { id: 'mentorship', label: 'Mentors Connect' }
          ].map(tab => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setPeopleTab(tab.id)}
              className={`min-h-[44px] py-2 px-5 rounded-full font-heading font-bold text-[11px] uppercase tracking-wider transition-all ${peopleTab === tab.id ? 'bg-concept-green text-white shadow-md' : 'bg-white text-concept-deep border border-concept-deep/15 hover:border-concept-green/40'}`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      )}
      {activeSubSection === 'tools' && (
        <div className="flex flex-wrap gap-2 mb-8">
          {[
            { id: 'maintenance', label: 'Data Maintenance' },
            { id: 'email', label: 'Email & Announcements' },
            { id: 'b2b', label: 'B2B Partners' }
          ].map(tab => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setToolsTab(tab.id)}
              className={`min-h-[44px] py-2 px-5 rounded-full font-heading font-bold text-[11px] uppercase tracking-wider transition-all ${toolsTab === tab.id ? 'bg-concept-green text-white shadow-md' : 'bg-white text-concept-deep border border-concept-deep/15 hover:border-concept-green/40'}`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      )}

      {/* OVERVIEW (admin simplification): action queues first, then one
          compact money snapshot. Nothing else lives on the landing. */}
      {activeSubSection === 'overview' && (
        <div className="space-y-8 animate-fade-up">
          <div>
            <span className="font-mono text-2xs uppercase tracking-widest text-concept-ink/50 block">OVERVIEW</span>
            <h3 className="font-heading font-bold text-lg text-concept-deep mt-0.5">What needs you</h3>
            <p className="font-mono text-[10px] uppercase tracking-wider text-concept-ink/50 mt-2">
              {adminStats?.approvedTeachers ?? '—'} approved teachers · {adminStats?.registeredParents ?? '—'} registered parents · {adminStats?.activeStudents ?? '—'} active students
              {adminStats?.newTeachersThisWeek != null && adminStats?.newParentsThisWeek != null
                ? ` · +${adminStats.newTeachersThisWeek} teachers, +${adminStats.newParentsThisWeek} parents this week`
                : ''}
            </p>
          </div>

          <div className="bg-white border border-concept-deep/10 rounded-3xl shadow-sm overflow-hidden">
            {[
              { title: 'Teacher vetting', count: pendingApps.length, sub: oldestWaitLabel(pendingApps.map(a => a.createdAt)), go: () => goToQueue('people', () => { setPeopleTab('teachers'); showTeacherQueue('pending'); }) },
              { title: 'Academy practicals to mark', count: practicalQueue.length, sub: oldestWaitLabel(practicalQueue.map(i => i.submittedAt)), go: () => goToQueue('people', () => setPeopleTab('teachers')) },
              { title: 'Payout requests', count: pendingPayouts.length, sub: failedPayouts.length > 0 ? `${failedPayouts.length} failed — action required` : (pendingPayouts.length > 0 ? `${formatCurrency(convertMinor(pendingPayoutsTotal, selectedCurrency), selectedCurrency)} waiting · ${oldestWaitLabel(pendingPayouts.map(p => p.date)) || ''}` : null), go: () => goToQueue('money', () => setMoneyTab('finance')) },
              { title: 'Disputes open', count: openDisputes.length, sub: oldestWaitLabel(openDisputes.map(d => d.createdAt || d.reportedAt)), go: () => goToQueue('money', () => setMoneyTab('disputes')) },
              { title: 'Concierge requests unassigned', count: unassignedOnlyRequests.length, sub: overdueOnlyRequests.length > 0 ? `${overdueOnlyRequests.length} overdue >4h` : oldestWaitLabel(unassignedOnlyRequests.map(r => r.submittedAt || r.createdAt)), go: () => goToQueue('requests') },
              { title: 'Match approvals awaiting decision', count: matchApprovalRequests.length, sub: oldestWaitLabel(matchApprovalRequests.map(r => r.submittedAt || r.createdAt)), go: () => goToQueue('requests') },
              { title: 'ID check exceptions', count: idExceptionApps.length, sub: oldestWaitLabel(idExceptionApps.map(a => a.createdAt)), go: () => goToQueue('people', () => { setPeopleTab('teachers'); showTeacherQueue('id_exceptions'); }) }
            ].map((row, i) => (
              <button
                key={row.title}
                type="button"
                onClick={row.go}
                className={`w-full min-h-[44px] flex items-center justify-between gap-4 px-5 py-4 text-left hover:bg-concept-mist/40 transition-colors ${i > 0 ? 'border-t border-concept-deep/5' : ''}`}
              >
                <span>
                  <span className="font-heading font-bold text-sm text-concept-deep block">{row.title}</span>
                  <span className="font-mono text-[9px] uppercase tracking-wider text-concept-ink/50 block mt-0.5">{row.count > 0 ? (row.sub || 'Waiting') : 'Queue cleared'}</span>
                </span>
                <span className="flex items-center gap-3 shrink-0">
                  <span className="font-heading font-extrabold text-2xl text-concept-deep">{row.count}</span>
                  <span className="text-concept-green font-bold">→</span>
                </span>
              </button>
            ))}
          </div>

          {/* Money-loop pulse (gap audit A3 + the stuck half of A2):
              today's bookings, lessons and reviews from
              /api/admin/stats `pulse` (Africa/Lagos day), plus the
              chase list the loop can silently stall on — lessons that
              ended and still await the parent's sign-off, oldest first,
              with the escrow each one is holding. A null pulse (a source
              collection unreadable) renders unavailable, never zeros. */}
          <div>
            <span className="font-mono text-2xs uppercase tracking-widest text-concept-ink/50 block">TODAY'S MONEY LOOP</span>
            <h3 className="font-heading font-bold text-lg text-concept-deep mt-0.5">Bookings → lessons → sign-off → review</h3>
            {adminStats?.pulse ? (
              <>
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mt-4">
                  <div className="bg-white border border-concept-deep/10 rounded-3xl p-5 shadow-sm">
                    <span className="font-mono text-[9px] uppercase tracking-wider text-concept-ink/50 block">Bookings today</span>
                    <span className="font-heading font-extrabold text-2xl text-concept-deep block mt-1">{adminStats.pulse.bookingsToday}</span>
                    <span className="font-mono text-[9px] text-concept-ink/40 block mt-1">Made today, still active</span>
                  </div>
                  <div className="bg-white border border-concept-deep/10 rounded-3xl p-5 shadow-sm">
                    <span className="font-mono text-[9px] uppercase tracking-wider text-concept-ink/50 block">Lessons today</span>
                    <span className="font-heading font-extrabold text-2xl text-concept-deep block mt-1">{adminStats.pulse.lessonsToday}</span>
                    <span className="font-mono text-[9px] text-concept-ink/40 block mt-1">Scheduled for today</span>
                  </div>
                  <div className={`bg-white border rounded-3xl p-5 shadow-sm ${adminStats.pulse.signOffsPending.count > 0 ? 'border-amber-300 ring-2 ring-amber-200/60' : 'border-concept-deep/10'}`}>
                    <span className="font-mono text-[9px] uppercase tracking-wider text-concept-ink/50 block">Sign-offs pending</span>
                    <span className="font-heading font-extrabold text-2xl text-concept-deep block mt-1">{adminStats.pulse.signOffsPending.count}</span>
                    <span className="font-mono text-[9px] text-concept-ink/40 block mt-1">
                      {adminStats.pulse.signOffsPending.count > 0
                        ? `${formatCurrency(convertMinor(adminStats.pulse.signOffsPending.heldMinor, selectedCurrency), selectedCurrency)} held${ageLabel(adminStats.pulse.signOffsPending.oldestAgeMs) ? ` · oldest ${ageLabel(adminStats.pulse.signOffsPending.oldestAgeMs)}` : ''}`
                        : 'No lesson is waiting on a parent'}
                    </span>
                  </div>
                  <div className="bg-white border border-concept-deep/10 rounded-3xl p-5 shadow-sm">
                    <span className="font-mono text-[9px] uppercase tracking-wider text-concept-ink/50 block">Reviews today</span>
                    <span className="font-heading font-extrabold text-2xl text-concept-deep block mt-1">{adminStats.pulse.reviewsToday}</span>
                    <span className="font-mono text-[9px] text-concept-ink/40 block mt-1">Arrived today</span>
                  </div>
                </div>
                {adminStats.pulse.signOffsPending.items.length > 0 && (
                  <div className="bg-amber-50/60 border border-amber-200 rounded-3xl shadow-sm overflow-hidden mt-4">
                    <span className="font-mono text-[9px] uppercase tracking-wider text-amber-700 font-bold block px-5 pt-4">Ended lessons still awaiting parent sign-off — oldest first</span>
                    {adminStats.pulse.signOffsPending.items.map((item, i) => (
                      <div key={item.id || i} className={`flex items-center justify-between gap-4 px-5 py-3 ${i > 0 ? 'border-t border-amber-200/60' : ''}`}>
                        <span className="font-sans text-xs text-concept-ink/80">
                          <b className="text-concept-deep">{item.studentName || 'Student'}</b>
                          {item.teacherName ? <> with {item.teacherName}</> : null}
                          {item.subject ? <> · {item.subject}</> : null}
                          {ageLabel(item.ageMs) ? <> · ended {ageLabel(item.ageMs)} ago</> : null}
                        </span>
                        <span className="font-mono text-[10px] font-bold text-amber-700 shrink-0">
                          {item.heldMinor > 0
                            ? `${formatCurrency(convertMinor(item.heldMinor, selectedCurrency), selectedCurrency)} held`
                            : 'Escrow already released'}
                        </span>
                      </div>
                    ))}
                    {adminStats.pulse.signOffsPending.count > adminStats.pulse.signOffsPending.items.length && (
                      <span className="font-mono text-[9px] text-amber-700 block px-5 pb-4">
                        + {adminStats.pulse.signOffsPending.count - adminStats.pulse.signOffsPending.items.length} more waiting — the count and held total above cover all of them
                      </span>
                    )}
                  </div>
                )}
              </>
            ) : (
              <p className="font-mono text-[10px] uppercase tracking-wider text-amber-600 font-bold mt-3">
                {adminStats ? 'Temporarily unavailable — retrying' : 'Connecting to live data…'}
              </p>
            )}
          </div>

          {/* Teacher no-shows (Emmanuel, 4 Dec 2026): the exceptions
              half of the loop, beside the pulse — REPORTED no-shows
              (parent reported; the hold was refunded in full and a
              strike recorded) and SUSPECTED ones (confirmed lessons
              past start + the 20-minute grace with no clock-in and no
              report yet — the ones a silent parent would hide). From
              /api/admin/stats `noShows`; a null block (sessions
              collection unreadable) renders unavailable, never zeros. */}
          <div>
            <span className="font-mono text-2xs uppercase tracking-widest text-concept-ink/50 block">TEACHER NO-SHOWS</span>
            <h3 className="font-heading font-bold text-lg text-concept-deep mt-0.5">Lessons that never happened</h3>
            {adminStats?.noShows ? (
              <>
                <div className="grid grid-cols-2 gap-4 mt-4">
                  <div className={`bg-white border rounded-3xl p-5 shadow-sm ${adminStats.noShows.reported.count > 0 ? 'border-rose-300 ring-2 ring-rose-200/60' : 'border-concept-deep/10'}`}>
                    <span className="font-mono text-[9px] uppercase tracking-wider text-concept-ink/50 block">Reported no-shows</span>
                    <span className="font-heading font-extrabold text-2xl text-concept-deep block mt-1">{adminStats.noShows.reported.count}</span>
                    <span className="font-mono text-[9px] text-concept-ink/40 block mt-1">
                      {adminStats.noShows.reported.count > 0
                        ? `${formatCurrency(convertMinor(adminStats.noShows.reported.refundedMinor, selectedCurrency), selectedCurrency)} refunded to parents in full`
                        : 'No parent has reported a no-show'}
                    </span>
                  </div>
                  <div className={`bg-white border rounded-3xl p-5 shadow-sm ${adminStats.noShows.suspected.count > 0 ? 'border-amber-300 ring-2 ring-amber-200/60' : 'border-concept-deep/10'}`}>
                    <span className="font-mono text-[9px] uppercase tracking-wider text-concept-ink/50 block">Suspected — awaiting a report</span>
                    <span className="font-heading font-extrabold text-2xl text-concept-deep block mt-1">{adminStats.noShows.suspected.count}</span>
                    <span className="font-mono text-[9px] text-concept-ink/40 block mt-1">
                      {adminStats.noShows.suspected.count > 0
                        ? `${formatCurrency(convertMinor(adminStats.noShows.suspected.heldMinor, selectedCurrency), selectedCurrency)} still held in escrow`
                        : 'No lesson is past its start without a clock-in'}
                    </span>
                  </div>
                </div>
                {adminStats.noShows.reported.items.length > 0 && (
                  <div className="bg-rose-50/60 border border-rose-200 rounded-3xl shadow-sm overflow-hidden mt-4">
                    <span className="font-mono text-[9px] uppercase tracking-wider text-rose-700 font-bold block px-5 pt-4">Reported — refunded in full, strike recorded</span>
                    {adminStats.noShows.reported.items.map((item, i) => (
                      <div key={item.id || i} className={`flex items-center justify-between gap-4 px-5 py-3 ${i > 0 ? 'border-t border-rose-200/60' : ''}`}>
                        <span className="font-sans text-xs text-concept-ink/80">
                          <b className="text-concept-deep">{item.teacherName || 'Tutor'}</b>
                          {item.studentName ? <> · {item.studentName}</> : null}
                          {item.subject ? <> · {item.subject}</> : null}
                          {item.parentName ? <> · parent {item.parentName}</> : null}
                          {item.strikeNumber ? <> · strike {item.strikeNumber}</> : null}
                        </span>
                        <span className="font-mono text-[10px] font-bold text-rose-700 shrink-0">
                          {formatCurrency(convertMinor(item.refundedMinor, selectedCurrency), selectedCurrency)} refunded
                        </span>
                      </div>
                    ))}
                    {adminStats.noShows.reported.count > adminStats.noShows.reported.items.length && (
                      <span className="font-mono text-[9px] text-rose-700 block px-5 pb-4">
                        + {adminStats.noShows.reported.count - adminStats.noShows.reported.items.length} more — the count and refunded total above cover all of them
                      </span>
                    )}
                  </div>
                )}
                {adminStats.noShows.suspected.items.length > 0 && (
                  <div className="bg-amber-50/60 border border-amber-200 rounded-3xl shadow-sm overflow-hidden mt-4">
                    <span className="font-mono text-[9px] uppercase tracking-wider text-amber-700 font-bold block px-5 pt-4">Suspected — past start + 20 minutes, no clock-in, no report yet</span>
                    {adminStats.noShows.suspected.items.map((item, i) => (
                      <div key={item.id || i} className={`flex items-center justify-between gap-4 px-5 py-3 ${i > 0 ? 'border-t border-amber-200/60' : ''}`}>
                        <span className="font-sans text-xs text-concept-ink/80">
                          <b className="text-concept-deep">{item.teacherName || 'Tutor'}</b>
                          {item.studentName ? <> · {item.studentName}</> : null}
                          {item.subject ? <> · {item.subject}</> : null}
                          {item.slotDay ? <> · {item.slotDay}{item.slotTime ? ` at ${item.slotTime}` : ''}</> : null}
                          {ageLabel(item.overdueMs) ? <> · {ageLabel(item.overdueMs)} past the grace</> : null}
                        </span>
                        <span className="font-mono text-[10px] font-bold text-amber-700 shrink-0">
                          {item.heldMinor > 0
                            ? `${formatCurrency(convertMinor(item.heldMinor, selectedCurrency), selectedCurrency)} held`
                            : 'Escrow already released'}
                        </span>
                      </div>
                    ))}
                    {adminStats.noShows.suspected.count > adminStats.noShows.suspected.items.length && (
                      <span className="font-mono text-[9px] text-amber-700 block px-5 pb-4">
                        + {adminStats.noShows.suspected.count - adminStats.noShows.suspected.items.length} more — the count and held total above cover all of them
                      </span>
                    )}
                  </div>
                )}
              </>
            ) : (
              <p className="font-mono text-[10px] uppercase tracking-wider text-amber-600 font-bold mt-3">
                {adminStats ? 'Temporarily unavailable — retrying' : 'Connecting to live data…'}
              </p>
            )}
          </div>

          {/* Money snapshot: the same stats figures the Money view
              totals are built from — one compact row, honest degraded
              rendering, no second set of numbers. */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-white border border-concept-deep/10 rounded-3xl p-5 shadow-sm">
              <span className="font-mono text-[9px] uppercase tracking-wider text-concept-ink/50 block">Disbursed to date</span>
              <span className="font-heading font-bold text-2xl text-concept-deep block mt-1">{adminStats?.disbursedToDate != null ? formatCurrency(convertMinor(adminStats.disbursedToDate, selectedCurrency), selectedCurrency) : '—'}</span>
              {adminStats?.unavailableCollections?.includes('payout_requests') ? <span className="font-mono text-[9px] text-amber-600 font-bold block mt-1">Temporarily unavailable — retrying</span> : <span className="font-mono text-[9px] text-concept-ink/40 block mt-1">To verified teacher accounts</span>}
            </div>
            <div className="bg-white border border-concept-deep/10 rounded-3xl p-5 shadow-sm">
              <span className="font-mono text-[9px] uppercase tracking-wider text-concept-ink/50 block">Held in Live Escrow</span>
              <span className="font-heading font-bold text-2xl text-concept-green block mt-1">{adminStats?.heldInEscrow != null ? formatCurrency(convertMinor(adminStats.heldInEscrow, selectedCurrency), selectedCurrency) : '—'}</span>
              {adminStats?.unavailableCollections?.includes('wallets') ? <span className="font-mono text-[9px] text-amber-600 font-bold block mt-1">Temporarily unavailable — retrying</span> : <span className="font-mono text-[9px] text-concept-ink/40 block mt-1">Locked for booked lessons</span>}
            </div>
            <div className="bg-white border border-concept-deep/10 rounded-3xl p-5 shadow-sm">
              <span className="font-mono text-[9px] uppercase tracking-wider text-concept-ink/50 block">Commission Balance</span>
              <span className="font-heading font-bold text-2xl text-concept-deep block mt-1">{formatCurrency(convertMinor(adminWalletBalance, selectedCurrency), selectedCurrency)}</span>
              <span className="font-mono text-[9px] text-concept-ink/40 block mt-1">Admin wallet — full detail under Money</span>
            </div>
          </div>
        </div>
      )}

      {/* RECONCILIATION (GET /api/admin/reconcile): the single point
          where platform money records are lined up against live
          Paystack data, discrepancy-first. Read-only panel — see
          ReconciliationPanel.jsx / server/lib/adminReconcile.js. */}
      {activeSubSection === 'money' && moneyTab === 'reconcile' && (
        <div className="animate-fade-up">
          <ReconciliationPanel />
        </div>
      )}

      {/* SECTION 1: FINANCIALS & PAYOUTS */}
      {activeSubSection === 'money' && moneyTab === 'finance' && (
        <div className="space-y-8 animate-fade-up">
          {/* MONEY VIEW (GET /api/admin/money): current totals, period
              flows and the revenue block. Periods are Africa/Lagos
              calendar windows resolved server-side. Figures arrive null
              when a source collection could not be read — the cards
              render "— / temporarily unavailable", never a fake zero. */}
          <div className="space-y-4">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <span className="font-mono text-2xs uppercase tracking-widest text-concept-ink/50 block">MONEY VIEW</span>
                <h3 className="font-heading font-bold text-lg text-concept-deep mt-0.5">Platform Money</h3>
              </div>
              <div className="flex flex-wrap gap-2">
                {[
                  ['today', 'Today'],
                  ['week', 'This Week'],
                  ['month', 'This Month'],
                  ['custom', 'Custom Range'],
                ].map(([kind, label]) => (
                  <button
                    key={kind}
                    type="button"
                    onClick={() => setMoneyPeriod(kind)}
                    className={`min-h-[44px] px-4 rounded-xl border text-xs font-bold transition-all ${moneyPeriod === kind ? 'bg-concept-green text-white border-concept-deep' : 'bg-white text-concept-ink border-concept-deep/15 hover:border-concept-green/40'}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {moneyPeriod === 'custom' && (
              <div className="flex flex-wrap items-end gap-3 bg-white border border-concept-deep/10 rounded-3xl p-4 shadow-sm">
                <label className="block">
                  <span className="font-mono text-[9px] uppercase tracking-wider text-concept-ink/50 block mb-1">From</span>
                  <input
                    type="date"
                    value={moneyFrom}
                    onChange={(e) => setMoneyFrom(e.target.value)}
                    className="min-h-[44px] bg-concept-mist/60 border border-concept-deep/10 rounded-xl px-3 text-sm focus:outline-none"
                  />
                </label>
                <label className="block">
                  <span className="font-mono text-[9px] uppercase tracking-wider text-concept-ink/50 block mb-1">To</span>
                  <input
                    type="date"
                    value={moneyTo}
                    onChange={(e) => setMoneyTo(e.target.value)}
                    className="min-h-[44px] bg-concept-mist/60 border border-concept-deep/10 rounded-xl px-3 text-sm focus:outline-none"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => fetchMoneyView('custom', moneyFrom, moneyTo)}
                  className="min-h-[44px] px-5 rounded-xl bg-concept-green text-white text-xs font-bold hover:opacity-90 transition-all"
                >
                  Apply Range
                </button>
              </div>
            )}

            {moneyError && (
              <p className="font-mono text-[10px] text-rose-600 font-bold">{moneyError}</p>
            )}

            {(() => {
              const fmt = (minor) => formatCurrency(convertMinor(minor, selectedCurrency), selectedCurrency);
              const unav = moneyData?.unavailableCollections || [];
              const srcDown = (...cols) => cols.some((c) => unav.includes(c));
              const periodLabel = moneyData?.period
                ? (() => {
                    const opts = { timeZone: 'Africa/Lagos', day: 'numeric', month: 'short', year: 'numeric' };
                    const start = new Date(moneyData.period.start).toLocaleDateString('en-GB', opts);
                    const end = new Date(new Date(moneyData.period.end).getTime() - 86400000).toLocaleDateString('en-GB', opts);
                    return start === end ? start : `${start} – ${end}`;
                  })()
                : '';
              return (
                <>
                  <div>
                    <span className="font-mono text-[9px] uppercase tracking-wider text-concept-ink/40 block mb-2">Totals — right now</span>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                      <MoneyFigureCard label="Total Parent Wallet Balances" value={moneyData?.totals?.parentWalletBalances} fmt={fmt} unavailable={srcDown('wallets', 'users')} note="Spendable balance across parent wallets" />
                      <MoneyFigureCard label="Held in Escrow" value={moneyData?.totals?.heldInEscrow} fmt={fmt} unavailable={srcDown('wallets')} note="Locked for booked lessons" accent />
                      <MoneyFigureCard label="Retained Commission (Unreleased)" value={moneyData?.totals?.commissionBalance} fmt={fmt} unavailable={srcDown('transactions')} note="Settled commission held on the platform, not yet released to bank — summed from the ledger" />
                    </div>
                    <div className="mt-4 flex flex-col sm:flex-row sm:items-center gap-3">
                      <button
                        type="button"
                        onClick={handleReleaseCommission}
                        disabled={commissionRelease.status === 'working'}
                        className="min-h-[44px] px-5 bg-concept-green hover:bg-concept-deep text-white rounded-xl font-heading font-bold text-xs uppercase tracking-wider transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                        title="Send the retained (unreleased) commission to the bank account configured on the server (COMMISSION_SWEEP_* settings) — the destination is never typed here and never guessed"
                      >
                        {commissionRelease.status === 'working' ? 'Releasing…' : 'Release commission to bank'}
                      </button>
                      {commissionRelease.message && (
                        <p className={`font-mono text-[10px] font-bold ${commissionRelease.status === 'error' ? 'text-rose-600' : 'text-emerald-700'}`}>
                          {commissionRelease.message}
                        </p>
                      )}
                    </div>
                    <p className="font-sans text-[11px] text-concept-ink/55 leading-relaxed">
                      Moves the retained commission{moneyData?.totals?.commissionBalance != null ? ` (${fmt(moneyData.totals.commissionBalance)})` : ''} to the Morichcare account configured on the server. It answers "not configured" until the sweep account is set.
                    </p>
                  </div>

                  <div>
                    <span className="font-mono text-[9px] uppercase tracking-wider text-concept-ink/40 block mb-2">
                      Flows{periodLabel ? ` — ${periodLabel} (Africa/Lagos)` : ''}
                    </span>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
                      <MoneyFigureCard label="Top-ups Received" value={moneyData?.flows?.topupsReceived} fmt={fmt} unavailable={srcDown('transactions')} note="Card + bank transfer, credited" />
                      <MoneyFigureCard label="Booking Value (GMV)" value={moneyData?.flows?.bookingValue} fmt={fmt} unavailable={srcDown('sessions')} note="Active bookings created in period" />
                      <MoneyFigureCard label="Escrow Released" value={moneyData?.flows?.escrowReleased} fmt={fmt} unavailable={srcDown('transactions')} note="Lessons completed & settled" />
                      <MoneyFigureCard label="Commission Earned" value={moneyData?.flows?.commissionEarned} fmt={fmt} unavailable={srcDown('transactions')} note="Platform share of released lessons" />
                      <MoneyFigureCard label="Payouts Disbursed" value={moneyData?.flows?.payoutsDisbursed} fmt={fmt} unavailable={srcDown('payout_requests')} note="Approved payouts in period" />
                    </div>
                  </div>

                  <div>
                    <span className="font-mono text-[9px] uppercase tracking-wider text-concept-ink/40 block mb-2">Revenue</span>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                      <MoneyFigureCard
                        label="MRR"
                        value={moneyData?.revenue?.mrr}
                        fmt={fmt}
                        unavailable={srcDown('transactions')}
                        note={moneyData?.commissionRate != null
                          ? `${moneyData.commissionRate}% commission on released lessons, trailing 30 days`
                          : 'Commission on released lessons, trailing 30 days'}
                      />
                      <MoneyFigureCard label="Commission This Month" value={moneyData?.revenue?.commissionMonthToDate} fmt={fmt} unavailable={srcDown('transactions')} note="Month to date (Africa/Lagos)" />
                      <MoneyFigureCard label="Active Term Series" value={moneyData?.revenue?.activeSeriesCount} fmt={fmt} isCount unavailable={srcDown('sessions')} note="Series with lessons still to run" />
                      <MoneyFigureCard label="Booked Recurring Value" value={moneyData?.revenue?.bookedRecurringValue} fmt={fmt} unavailable={srcDown('sessions')} note="Remaining unreleased series lessons" />
                    </div>
                  </div>

                  {/* TAGGED PURPOSE SPLIT (11 Dec 2026): every payment
                      tagged EDUVISTAR / Morichcare Educational
                      Enterprise / purpose, so this money is separable
                      from DSS/CloseCraft inside the shared Paystack
                      business. Legacy records are classified from
                      their shape; unclassifiable ones are counted
                      honestly, never allocated. */}
                  <div>
                    <div className="flex flex-wrap items-end justify-between gap-3 mb-2">
                      <span className="font-mono text-[9px] uppercase tracking-wider text-concept-ink/40 block">
                        Tagged split — EduVistar · Morichcare Educational Enterprise (RC 2819279){periodLabel ? ` — ${periodLabel}` : ''}
                      </span>
                      <button
                        type="button"
                        onClick={downloadTaggedPaymentsCsv}
                        className="min-h-[44px] px-5 rounded-xl border border-concept-deep/15 bg-white text-xs font-bold text-concept-ink hover:border-concept-green/40 transition-all"
                      >
                        Download payments CSV
                      </button>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
                      <MoneyFigureCard label="Collected" value={moneyData?.taggedSplit?.collected} fmt={fmt} unavailable={srcDown('transactions')} note="Credited top-ups + Academy card payments" />
                      <MoneyFigureCard label="Held in Escrow (now)" value={moneyData?.taggedSplit?.heldInEscrow} fmt={fmt} unavailable={srcDown('wallets')} note="Locked for booked lessons, right now" />
                      <MoneyFigureCard label="Escrow Released" value={moneyData?.taggedSplit?.escrowReleased} fmt={fmt} unavailable={srcDown('transactions')} note="Settled lessons in period" />
                      <MoneyFigureCard label="Commission Retained (now)" value={moneyData?.taggedSplit?.commissionRetained} fmt={fmt} unavailable={srcDown('transactions')} note="Earned, not yet swept to bank" />
                      <MoneyFigureCard label="Commission Swept" value={moneyData?.taggedSplit?.commissionSwept} fmt={fmt} unavailable={srcDown('commission_sweeps')} note="Successful sweeps in period" />
                      <MoneyFigureCard label="Teacher Payouts" value={moneyData?.taggedSplit?.payouts} fmt={fmt} unavailable={srcDown('payout_requests')} note="Approved payouts in period" />
                      <MoneyFigureCard label="Refunds to Wallets" value={moneyData?.taggedSplit?.refunds} fmt={fmt} unavailable={srcDown('transactions')} note="Booking refunds — stays on-platform" />
                      <MoneyFigureCard label="Paystack Fees (known)" value={moneyData?.taggedSplit?.fees} fmt={fmt} unavailable={srcDown('transactions')} note={moneyData?.taggedSplit?.feesComplete ? 'Stamped on every collected charge' : `${moneyData?.taggedSplit?.feesUnknownCount ?? '—'} collected charge(s) predate fee stamping`} />
                      <MoneyFigureCard label="Net vs Paystack Balance" value={moneyData?.taggedSplit?.netExternal} fmt={fmt} unavailable={srcDown('transactions', 'payout_requests', 'commission_sweeps')} note={moneyData?.taggedSplit?.feesComplete ? 'Collected − fees − payouts − swept' : 'Collected − known fees − payouts − swept (upper bound)'} accent />
                      <MoneyFigureCard label="Unclassified Records" value={moneyData?.taggedSplit?.unclassifiedCount} fmt={fmt} isCount unavailable={srcDown('transactions')} note="Ledger rows in period that prove no purpose" />
                    </div>
                    <p className="font-sans text-[11px] text-concept-ink/55 leading-relaxed mt-3">
                      {moneyData?.taggedSplit
                        ? `${moneyData.taggedSplit.taggedCount ?? '—'} tagged + ${moneyData.taggedSplit.legacyClassifiedCount ?? '—'} legacy-classified of ${moneyData.taggedSplit.recordsInPeriod ?? '—'} ledger records in this period. The CSV carries every record with its product, entity, purpose and reference.`
                        : 'Loading the tagged split…'}
                    </p>
                  </div>
                </>
              );
            })()}
          </div>

          <div className="space-y-8">
            <div className="space-y-8">
              {/* Payout approval queue */}
              <div className="bg-white border border-concept-deep/10 rounded-[2.5rem] p-6 shadow-sm space-y-6">
              <div className="flex justify-between items-center border-b border-concept-deep/5 pb-3">
                <div>
                  <span className="font-mono text-2xs uppercase tracking-widest text-concept-ink/50 block">SETTLEMENT ENGINE</span>
                  <h3 className="font-heading font-bold text-lg text-concept-deep">Payout Queue Log</h3>
                </div>
                <button
                  onClick={handleBulkApprovePayouts}
                  disabled={bulkApproving}
                  className="font-mono text-[9px] uppercase tracking-widest text-concept-green font-bold border border-concept-green/20 px-3 py-1.5 rounded-full hover:bg-concept-deep hover:text-white transition-all duration-300 flex items-center gap-1.5 disabled:opacity-50"
                >
                  {bulkApproving ? 'Approving…' : 'Approve All Pending'}
                </button>
              </div>
              <p className="font-sans text-[10px] text-concept-ink/55 leading-relaxed">
                Approve All Pending approves every pending request in this queue. Each sends real money from the Paystack balance — check the balance below first.
              </p>

              {/* What approvals actually draw on (Emmanuel, 5 Dec 2026):
                  the Paystack available balance. It settles on business
                  days (T+1) — a different event from lesson escrow being
                  released into a teacher's wallet on this platform, and
                  the copy keeps the two apart. Null = unreadable right
                  now, shown as such, never invented. */}
              <div className="bg-concept-mist/40 border border-concept-deep/10 rounded-2xl px-4 py-3">
                <span className="font-mono text-[9px] uppercase tracking-wider text-concept-ink/50 block">Paystack balance available for payouts</span>
                <span className="font-heading font-extrabold text-xl text-concept-deep block mt-0.5">
                  {paystackAvailableMinor != null ? formatCurrency(convertMinor(paystackAvailableMinor, selectedCurrency), selectedCurrency) : 'Unavailable — could not be read'}
                </span>
                <span className="font-sans text-[10px] text-concept-ink/55 block mt-1 leading-relaxed">
                  Approvals pay out from this balance. Card top-ups settle into it on business days — separately from lesson money released to teacher wallets on this platform.
                </span>
              </div>

              {/* Payout Queue Filters */}
              <div className="grid grid-cols-3 gap-2 bg-concept-mist/10 p-2.5 rounded-2xl border border-concept-deep/5 text-[9px] font-mono">
                <div>
                  <label className="block text-concept-ink/50 uppercase mb-1">Processor</label>
                  <select 
                    value={payoutFilterProcessor} 
                    onChange={(e) => setPayoutFilterProcessor(e.target.value)}
                    className="w-full bg-white border border-concept-deep/10 rounded-lg p-1 text-[9px] focus:outline-none"
                  >
                    <option value="All">All</option>
                    <option value="Paystack">Paystack</option>
                    <option value="Wise">Wise</option>
                  </select>
                </div>
                <div>
                  <label className="block text-concept-ink/50 uppercase mb-1">Status</label>
                  <select 
                    value={payoutFilterStatus} 
                    onChange={(e) => setPayoutFilterStatus(e.target.value)}
                    className="w-full bg-white border border-concept-deep/10 rounded-lg p-1 text-[9px] focus:outline-none"
                  >
                    <option value="All">All</option>
                    <option value="Unverified">Unverified</option>
                    <option value="Pending">Pending</option>
                    <option value="Failed">Failed</option>
                    <option value="Processing">Processing</option>
                    <option value="Paid">Paid</option>
                    <option value="Rejected">Rejected</option>
                  </select>
                </div>
                <div>
                  <label className="block text-concept-ink/50 uppercase mb-1">Amount</label>
                  <select 
                    value={payoutFilterAmount} 
                    onChange={(e) => setPayoutFilterAmount(e.target.value)}
                    className="w-full bg-white border border-concept-deep/10 rounded-lg p-1 text-[9px] focus:outline-none"
                  >
                    <option value="All">All</option>
                    <option value="Under 2M">Under ₦2M</option>
                    <option value="Over 2M">Over ₦2M</option>
                  </select>
                </div>
              </div>

              {/* Failed Payouts Retry Sub-Ledger */}
              {payouts.filter(p => p.status === 'Failed' && (payoutFilterProcessor === 'All' || p.processor === payoutFilterProcessor) && (payoutFilterStatus === 'All' || payoutFilterStatus === 'Failed')).length > 0 && (
                <div className="space-y-2.5">
                  <span className="font-mono text-[8px] font-bold text-rose-600 block tracking-wider uppercase animate-pulse">Failed Transfers (Action Required)</span>
                  <p className="font-sans text-[10px] text-concept-ink/60">A failed transfer automatically refunds the teacher's wallet, so the teacher can request a new payout. A failed payout request itself is closed — there is no retry.</p>
                  {payouts.filter(p => p.status === 'Failed' && (payoutFilterProcessor === 'All' || p.processor === payoutFilterProcessor)).map(p => (
                    <div key={p.id} className="border border-rose-200 bg-rose-50/10 rounded-2xl p-3 flex justify-between items-center text-xs">
                      <div>
                        <span className="font-bold text-concept-deep block">{p.name}</span>
                        <span className="font-mono text-[8px] text-rose-700 mt-0.5 block">{p.error}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className="space-y-3">
                <span className="font-mono text-[8px] text-concept-ink/50 uppercase block tracking-wider pt-2 border-t border-concept-deep/5">Payout Request Logs</span>
                {payouts.filter(p => p.status !== 'Failed' && 
                  (payoutFilterProcessor === 'All' || p.processor === payoutFilterProcessor) && 
                  (payoutFilterStatus === 'All' || p.status === payoutFilterStatus) && 
                  (payoutFilterAmount === 'All' || (payoutFilterAmount === 'Under 2M' ? p.amount < 200000000 : p.amount >= 200000000))
                ).map((pay) => (
                  <div key={pay.id} className="border border-concept-deep/10 rounded-2xl p-4 space-y-3 bg-concept-mist/5">
                    <div className="flex justify-between items-start gap-4">
                      <div>
                        <h4 className="font-heading font-bold text-xs text-concept-deep">{pay.name}</h4>
                        <span className="font-mono text-[9px] text-concept-ink/50 block uppercase mt-0.5">
                          Method: {pay.processor} · Scheduled: {pay.date}
                        </span>
                        {pay.bankDetails && pay.bankDetails.accountNumber && (
                          <div className="bg-concept-mist border border-concept-deep/10 p-2.5 rounded-xl text-[10px] text-concept-deep mt-2 font-mono space-y-0.5 w-fit">
                            <div className="font-bold text-concept-green uppercase tracking-wider text-[8px] mb-1">Destination Bank Account</div>
                            <div>Acc: <span className="font-bold text-concept-ink">{pay.bankDetails.accountNumber}</span></div>
                            <div>Name: <span className="font-bold text-concept-ink">{pay.bankDetails.accountName}</span></div>
                            <div>Bank: <span className="font-bold text-concept-ink">{pay.bankDetails.bankName || 'N/A'}</span></div>
                          </div>
                        )}
                        {(pay.transferReference || pay.transferStatus) && (
                          <span className="font-mono text-[8px] text-concept-ink/50 block mt-1.5 uppercase">
                            Transfer: {pay.transferReference || '—'} · Paystack status: {pay.transferStatus || '—'}
                          </span>
                        )}
                        {pay.status === 'Unverified' && (
                          <span className="font-sans text-[10px] text-amber-700 block mt-1 max-w-md">
                            Recorded as approved, but no Paystack-verified successful transfer is stored for this payout — do not treat it as paid. Run the payout recovery (dry-run first) to settle it.
                          </span>
                        )}
                      </div>
                      <div className="text-right">
                        <span className="font-heading font-bold text-xs text-concept-deep block">
                          {formatCurrency(convertMinor(pay.amount, selectedCurrency), selectedCurrency)}
                        </span>
                        <span className={`font-mono text-[8px] uppercase tracking-wider px-2 py-0.5 rounded-full border block w-fit ml-auto mt-1 ${
                          pay.status === 'Processing' || pay.status === 'Unverified'
                            ? 'bg-amber-50 border-amber-200 text-amber-800'
                            : 'bg-emerald-50 border-emerald-200 text-emerald-800 font-bold'
                        }`}>
                          {pay.status}
                        </span>
                      </div>
                    </div>

                    {pay.status === 'Pending' && (
                      <div className="flex flex-wrap gap-2 justify-end items-center pt-2 border-t border-concept-deep/5">
                        {pay.bankDetails?.accountNumber ? (
                          <button
                            onClick={() => handleExecuteDirectTransfer(pay)}
                            disabled={transferringPayoutId === pay.id}
                            className="bg-concept-green hover:bg-concept-deep/90 text-white font-mono text-[9px] uppercase font-bold py-1.5 px-3 rounded-lg flex items-center gap-1.5 shadow-sm transition-all disabled:opacity-50"
                          >
                            <CheckCircle2 className={`w-3 h-3 text-concept-green ${transferringPayoutId === pay.id ? 'animate-spin' : ''}`} />
                            {transferringPayoutId === pay.id ? 'Sending…' : `Approve & Send ${formatCurrency(convertMinor(pay.amount, selectedCurrency), selectedCurrency)}`}
                          </button>
                        ) : (
                          <button
                            onClick={() => handlePayoutAction(pay.id, 'Scheduled')}
                            className="bg-concept-green hover:bg-concept-deep/90 text-white font-mono text-[9px] uppercase font-bold py-1.5 px-3 rounded-lg shadow-sm transition-all"
                          >
                            Approve
                          </button>
                        )}
                        <button
                          onClick={() => handlePayoutAction(pay.id, 'Rejected')}
                          className="font-mono text-[9px] uppercase font-bold text-concept-green hover:underline"
                        >
                          Reject & Refund
                        </button>
                        {/* What each action does with real money, stated
                            on the row (persona review §9, rows 10–11). */}
                        <p className="w-full text-right font-sans text-[10px] text-concept-ink/55 leading-relaxed">
                          Approving sends {formatCurrency(convertMinor(pay.amount, selectedCurrency), selectedCurrency)} from the Paystack balance (shown above) to {pay.name}'s bank. If the balance can't cover it, nothing is sent and the amount returns to the teacher's wallet. Rejecting returns the amount to {pay.name}'s EduVistar wallet — nothing leaves the platform.
                        </p>
                      </div>
                    )}

                    {pay.status === 'Processing' && (
                      <div className="flex flex-wrap gap-2 justify-end items-center pt-2 border-t border-concept-deep/5">
                        <button
                          onClick={() => handleRecheckPayout(pay)}
                          disabled={recheckingPayoutId === pay.id}
                          className="bg-amber-600 hover:bg-amber-600/90 text-white font-mono text-[9px] uppercase font-bold py-1.5 px-3 rounded-lg shadow-sm transition-all disabled:opacity-50"
                        >
                          {recheckingPayoutId === pay.id ? 'Checking…' : 'Re-check transfer at Paystack'}
                        </button>
                        <p className="w-full text-right font-sans text-[10px] text-concept-ink/55 leading-relaxed">
                          Paystack accepted this transfer but had not confirmed it when it was approved, so it is NOT marked paid. Re-checking asks Paystack for the final state: success settles it as paid; failure refunds {pay.name}'s wallet.
                        </p>
                      </div>
                    )}
                  </div>
                ))}
              </div>

              {/* Automated 24h Escrow Release Engine & Holds */}
              <div className="bg-white border border-concept-deep/10 rounded-[2.5rem] p-6 shadow-sm space-y-4">
                <div className="flex flex-col sm:flex-row sm:justify-between sm:items-start gap-4">
                  <div className="min-w-0">
                    <span className="font-mono text-2xs uppercase tracking-widest text-concept-green font-bold block">TIMED ESCROW PROTOCOL</span>
                    <h3 className="font-heading font-bold text-base text-concept-deep mt-0.5">Automated 24h Escrow Release</h3>
                    <p className="font-sans text-[11px] text-concept-ink/60 mt-0.5">
                      Background cron auto-disburses tutor payouts 24h after class ends unless a dispute is lodged.
                    </p>
                  </div>
                  <button
                    onClick={handleTriggerEscrowCron}
                    disabled={isRunningEscrowCron}
                    className="shrink-0 max-sm:self-start max-sm:min-h-[44px] bg-concept-green hover:bg-concept-deep/90 text-white font-mono text-[9px] uppercase font-bold py-2 px-3.5 rounded-xl flex items-center gap-1.5 shadow-sm transition-all disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isRunningEscrowCron ? 'animate-spin' : ''}`} />
                    {isRunningEscrowCron ? 'Running...' : 'Run Escrow Cron ⚡'}
                  </button>
                </div>

                <div className="space-y-2 pt-2 border-t border-concept-deep/5">
                  <div className="flex justify-between items-center text-[10px] font-mono text-concept-ink/50">
                    <span>Sessions in 24h Cooling Window ({activeEscrowHolds.length})</span>
                    <span className="text-emerald-600 font-bold">● Active Escrow Worker</span>
                  </div>

                  {activeEscrowHolds.length === 0 ? (
                    <div className="p-4 bg-concept-mist/20 rounded-2xl border border-concept-deep/5 text-center text-[11px] text-concept-ink/50 font-sans">
                      All completed sessions have cleared their 24h cooling window and been settled to tutors.
                    </div>
                  ) : (
                    activeEscrowHolds.map(hold => (
                      <div key={hold.id} className="p-3 bg-concept-mist/30 border border-concept-deep/10 rounded-2xl flex justify-between items-center text-xs">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-concept-deep">{hold.teacherName}</span>
                            <span className="font-mono text-[8px] bg-concept-green/10 text-concept-deep px-1.5 py-0.5 rounded">{hold.subject}</span>
                          </div>
                          <span className="text-[10px] text-concept-ink/60 block mt-0.5">
                            Auto-release in: <b className="text-concept-green font-mono">{hold.timeLeftFormatted || 'under 24h'}</b>
                          </span>
                        </div>
                        <div className="text-right flex items-center gap-2">
                          <span className="font-mono font-bold text-concept-deep block">
                            {formatCurrency(convertMinor(hold.cost, selectedCurrency), selectedCurrency)}
                          </span>
                          <button
                            onClick={() => handleEarlyEscrowRelease(hold.id)}
                            className="font-mono text-[8px] uppercase tracking-wider bg-concept-green text-white px-2 py-1 rounded-lg hover:bg-concept-deep/90 font-bold"
                            title={`Releases this lesson's escrow to ${hold.teacherName} immediately, skipping the rest of the 24h cooling window`}
                          >
                            Release Escrow Now
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>

              {/* Withdraw Platform Commission Card */}
              <div className="bg-white border border-concept-deep/10 rounded-[2.5rem] p-6 shadow-sm space-y-4">
                <div>
                  <span className="font-mono text-2xs uppercase tracking-widest text-concept-ink/50 block">COMMISSION WITHDRAWAL</span>
                  <h3 className="font-heading font-bold text-lg text-concept-deep">Withdraw Commission</h3>
                  <span className="font-sans text-[10px] text-concept-ink/50 block mt-1">Transfer platform commission to connected bank/Paystack account.</span>
                </div>
                
                <form onSubmit={handleAdminWithdraw} className="space-y-3 font-sans text-xs">
                  <div>
                    <label className="font-bold text-[9px] uppercase tracking-wider text-concept-ink/50 block mb-1">Withdrawal Amount ({selectedCurrency})</label>
                    <input
                      type="number"
                      required
                      min="0.01"
                      step="any"
                      placeholder={`e.g. ${selectedCurrency === 'NGN' ? '10000' : '50'}`}
                      value={adminWithdrawAmount}
                      onChange={(e) => setAdminWithdrawAmount(e.target.value)}
                      className="w-full bg-concept-mist/30 border border-concept-deep/10 rounded-xl p-2.5 max-sm:min-h-[44px] focus:outline-none focus:border-concept-green"
                    />
                  </div>
                  <div>
                    <label className="block text-[9px] text-concept-ink/50 uppercase font-bold mb-1">Payout Method</label>
                    <select
                      value={adminPayoutMethod}
                      onChange={(e) => setAdminPayoutMethod(e.target.value)}
                      className="w-full bg-white border border-concept-deep/10 rounded-xl px-3 py-2 max-sm:min-h-[44px] text-xs focus:outline-none"
                    >
                      <option value="Wise Bank Direct">Wise Bank Direct</option>
                      <option value="Paystack Bank Account">Paystack Bank Account</option>
                    </select>
                  </div>
                  {adminPayoutMethod === 'Paystack Bank Account' && (
                    <div className="border border-concept-deep/10 bg-concept-mist/10 p-4 rounded-2xl space-y-3 mt-1.5 animate-fade-in text-[10px]">
                      <span className="font-mono text-[9px] text-concept-green font-bold tracking-widest uppercase block mb-1">Local NGN Bank Details</span>
                      <div className="space-y-2">
                        <div>
                          <label className="block text-[9px] text-concept-ink/50 uppercase font-bold mb-0.5">Account Number</label>
                          <input
                            type="text"
                            required
                            placeholder="e.g. 0123456789 (10 digits)"
                            maxLength="10"
                            value={adminAccountNumber}
                            onChange={(e) => setAdminAccountNumber(e.target.value.replace(/\D/g, ''))}
                            className="w-full bg-white border border-concept-deep/10 rounded-xl p-2 max-sm:min-h-[44px] focus:outline-none focus:border-concept-green text-xs"
                          />
                        </div>
                        <div>
                          <label className="block text-[9px] text-concept-ink/50 uppercase font-bold mb-0.5">Account Name</label>
                          <input
                            type="text"
                            required
                            placeholder="e.g. John Doe"
                            value={adminAccountName}
                            onChange={(e) => setAdminAccountName(e.target.value)}
                            className="w-full bg-white border border-concept-deep/10 rounded-xl p-2 max-sm:min-h-[44px] focus:outline-none focus:border-concept-green text-xs"
                          />
                        </div>
                        <div>
                          <label className="block text-[9px] text-concept-ink/50 uppercase font-bold mb-0.5">Select Bank</label>
                          <select
                            value={adminSelectedBankCode}
                            onChange={(e) => {
                              const val = e.target.value;
                              setAdminSelectedBankCode(val);
                              const bName = [
                                { code: '058', name: 'Guaranty Trust Bank (GTBank)' },
                                { code: '057', name: 'Zenith Bank' },
                                { code: '044', name: 'Access Bank' },
                                { code: '033', name: 'United Bank for Africa (UBA)' },
                                { code: '011', name: 'First Bank of Nigeria' },
                                { code: '050', name: 'Sterling Bank' },
                                { code: '219', name: 'Stanbic IBTC Bank' }
                              ].find(b => b.code === val)?.name || 'GTBank';
                              setAdminSelectedBankName(bName);
                            }}
                            className="w-full bg-white border border-concept-deep/10 rounded-xl p-2 max-sm:min-h-[44px] focus:outline-none text-xs"
                          >
                            <option value="058">Guaranty Trust Bank (GTBank)</option>
                            <option value="057">Zenith Bank</option>
                            <option value="044">Access Bank</option>
                            <option value="033">United Bank for Africa (UBA)</option>
                            <option value="011">First Bank of Nigeria</option>
                            <option value="050">Sterling Bank</option>
                            <option value="219">Stanbic IBTC Bank</option>
                          </select>
                        </div>
                      </div>
                    </div>
                  )}
                  <button
                    type="submit"
                    disabled={isRequestingAdminPayout || adminWalletBalance <= 0}
                    className="w-full py-2.5 bg-concept-green hover:bg-concept-deep/90 disabled:bg-concept-ink/20 text-white rounded-xl font-heading font-bold uppercase text-[10px] tracking-wider transition-colors"
                  >
                    {isRequestingAdminPayout ? 'Processing...' : 'Request Withdrawal'}
                  </button>
                  <p className="font-sans text-[10px] text-concept-ink/50 leading-relaxed">
                    Requests this amount from the admin wallet as a payout to the account selected above — the request joins the payout queue.
                  </p>
                  {adminPayoutMessage && (
                    <div className="text-center font-mono text-[9px] font-bold mt-2 animate-pulse text-emerald-600">
                      {adminPayoutMessage}
                    </div>
                  )}
                </form>
              </div>

            </div>
          </div>
          </div>
        </div>
      )}

      {/* SECTION 2: TEACHERS & VETTING QUEUE */}
      {activeSubSection === 'people' && peopleTab === 'teachers' && (
        <div className="space-y-6 animate-fade-up">
          {/* Vetting Header & Controls */}
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
            <div>
              <span className="font-mono text-2xs uppercase tracking-widest text-concept-green font-bold block mb-1">EDUCATOR ONBOARDING & QUALITY ASSURANCE</span>
              <h3 className="font-heading font-bold text-2xl text-concept-deep">Teacher Verification & Directory</h3>
              <p className="font-sans text-xs text-concept-ink/70 mt-0.5">
                Audit credentials, verify background clearance, and approve educator tiers.
              </p>
            </div>
          </div>

          {/* ACADEMY PRACTICAL MARKING QUEUE */}
          <div className="bg-white border border-concept-deep/10 rounded-3xl p-6 shadow-sm space-y-4">
            <div className="flex flex-wrap justify-between items-start gap-3">
              <div>
                <span className="font-mono text-2xs uppercase tracking-widest text-concept-green font-bold block mb-1">EDUVISTAR ACADEMY</span>
                <h4 className="font-heading font-bold text-lg text-concept-deep">Practical Marking Queue ({practicalQueue.length} awaiting)</h4>
                <p className="font-sans text-xs text-concept-ink/70 mt-0.5">
                  Mark each submitted practical against its module rubric and pass standard. A passed practical plus a passed quiz completes the module and unlocks the next one.
                </p>
              </div>
              <button onClick={fetchPracticalQueue} className="py-2 px-4 max-sm:min-h-[44px] rounded-full bg-concept-green text-white font-heading font-bold text-[10px] uppercase tracking-wider shrink-0">
                Refresh queue
              </button>
            </div>
            {practicalMarkMsg && (
              <div className="bg-concept-mist border border-concept-deep/10 text-concept-ink p-3 rounded-xl font-sans text-xs">{practicalMarkMsg}</div>
            )}
            {!practicalQueueLoaded ? (
              <button onClick={fetchPracticalQueue} className="py-2 px-5 rounded-full border border-concept-deep/20 text-concept-deep font-heading font-bold text-[10px] uppercase tracking-wider">
                Load pending practicals
              </button>
            ) : practicalQueue.length === 0 ? (
              <p className="font-sans text-xs text-concept-ink/60">No practicals are waiting for marking right now.</p>
            ) : (
              <div className="space-y-3">
                {practicalQueue.map(item => (
                  <div key={item.recordId} className="border border-concept-deep/10 rounded-2xl p-4 space-y-3">
                    <div className="flex flex-wrap justify-between items-start gap-3">
                      <div>
                        <span className="font-heading font-bold text-sm text-concept-ink block">{item.teacherName} — Module {item.moduleId}: {item.moduleTitle}</span>
                        <span className="font-sans text-2xs text-concept-ink/60 block">
                          Practical: {item.practicalTitle} · Submitted {item.submittedAt ? new Date(item.submittedAt).toLocaleString() : '—'} · Quiz {item.quizPassed ? 'passed ✓' : 'not yet passed'}
                        </span>
                      </div>
                      <button
                        onClick={() => setExpandedPractical(expandedPractical === item.recordId ? null : item.recordId)}
                        className="py-1.5 px-4 rounded-full bg-concept-green text-white font-heading font-bold text-[10px] uppercase tracking-wider shrink-0"
                      >
                        {expandedPractical === item.recordId ? 'Close' : 'Review submission'}
                      </button>
                    </div>
                    {expandedPractical === item.recordId && (
                      <div className="space-y-3 border-t border-concept-deep/10 pt-3">
                        {item.submission?.text && (
                          <div>
                            <span className="font-mono text-[9px] uppercase tracking-widest text-concept-green font-bold block mb-1">Teacher's written submission</span>
                            <p className="font-sans text-xs text-concept-ink/85 leading-relaxed whitespace-pre-line bg-concept-mist/70 rounded-xl p-3">{item.submission.text}</p>
                          </div>
                        )}
                        {item.submission?.artifactUrl && (
                          <div>
                            <span className="font-mono text-[9px] uppercase tracking-widest text-concept-green font-bold block mb-1">Uploaded evidence</span>
                            <a href={item.submission.artifactUrl} target="_blank" rel="noopener noreferrer" className="font-sans text-xs text-concept-green underline break-all">{item.submission.artifactUrl}</a>
                          </div>
                        )}
                        {item.submission?.checklistAttested && (
                          <p className="font-sans text-xs text-concept-ink/75">☑ The teacher attested completion of the module's checklist / pledge in full.</p>
                        )}
                        <div>
                          <span className="font-mono text-[9px] uppercase tracking-widest text-concept-green font-bold block mb-1">Rubric &amp; pass standard</span>
                          {(item.rubric || []).map((r, i) => (
                            <p key={i} className="font-sans text-2xs text-concept-ink/75 leading-relaxed">
                              <span className="font-semibold text-concept-ink">{r.criterion}:</span> {r.pass}
                            </p>
                          ))}
                          <p className="font-sans text-2xs text-concept-ink/60 leading-relaxed pt-1">
                            <span className="font-semibold">Pass standard:</span> {item.passStandard}
                          </p>
                        </div>
                        <textarea
                          value={practicalFeedback[item.recordId] || ''}
                          onChange={(e) => setPracticalFeedback(prev => ({ ...prev, [item.recordId]: e.target.value }))}
                          placeholder="Feedback for the teacher (required for Not yet — name the exact gap and what to redo)"
                          className="w-full bg-white border border-concept-deep/15 rounded-xl p-3 font-sans text-xs h-20 resize-y focus:outline-none focus:border-concept-green"
                        />
                        <div className="flex flex-wrap gap-2">
                          <button
                            disabled={practicalMarking === item.recordId}
                            onClick={() => markPractical(item, 'passed')}
                            className="py-2 px-5 rounded-full bg-emerald-600 text-white font-heading font-bold text-[10px] uppercase tracking-wider disabled:opacity-50"
                          >
                            Pass
                          </button>
                          <button
                            disabled={practicalMarking === item.recordId}
                            onClick={() => markPractical(item, 'not-yet')}
                            className="py-2 px-5 rounded-full bg-rose-600 text-white font-heading font-bold text-[10px] uppercase tracking-wider disabled:opacity-50"
                          >
                            Not yet — return with feedback
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* ONE TEACHERS LIST — status filter (Phase 2 merge: the old
              pipeline/directory switch and the Users-tab registry view
              of the same records are gone; this filter is the only
              switch, and the dossier still opens from the queue list) */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 bg-white border border-concept-deep/10 rounded-2xl p-2.5 shadow-sm">
            <div className="flex flex-wrap items-center gap-2">
              {[
                { id: 'pending', label: `Pending (${applications.filter(a => a.status === 'pending_approval' || a.status === 'onboarding').length})` },
                { id: 'revision', label: `Needs Revision (${applications.filter(a => a.status === 'needs_revision' || a.status === 'info_requested').length})` },
                { id: 'id_exceptions', label: `ID Exceptions (${idExceptionApps.length})` },
                { id: 'approved', label: `Approved (${applications.filter(a => a.verified || a.status === 'verified').length})` },
                { id: 'all', label: `All (${applications.length})` }
              ].map(f => (
                <button
                  key={f.id}
                  onClick={() => showTeacherQueue(f.id)}
                  className={`min-h-[44px] py-2 px-4 rounded-xl font-heading font-bold text-xs uppercase tracking-wider transition-all cursor-pointer ${
                    teacherStatusFilter === f.id
                      ? 'bg-concept-green text-white shadow-sm'
                      : 'text-concept-deep hover:bg-concept-deep/5'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={downloadTeachersCsv}
                className="py-1.5 px-3 max-sm:min-h-[44px] rounded-lg border border-concept-deep/20 hover:bg-concept-deep hover:text-white text-concept-deep text-xs font-mono font-bold flex items-center gap-1.5 transition-colors cursor-pointer"
                title="Download Teachers CSV"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export Teachers (CSV)</span>
              </button>
              <button
                onClick={fetchAdminData}
                className="p-1.5 max-sm:min-w-[44px] max-sm:min-h-[44px] max-sm:flex max-sm:items-center max-sm:justify-center rounded-lg border border-concept-deep/10 hover:bg-concept-deep/5 text-concept-deep transition-colors cursor-pointer"
                title="Refresh from server"
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* VIEW 1: EDUCATOR VETTING PIPELINE */}
          {teacherViewMode === 'pipeline' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
                
                {/* Left column application cards */}
                <div className="lg:col-span-7 space-y-4">
                  <div className="bg-white border border-concept-deep/10 rounded-[2.5rem] p-6 shadow-sm">
                    <div className="flex justify-between items-center mb-4">
                      <span className="font-mono text-2xs uppercase tracking-widest text-concept-ink/50 block">
                        EDUCATOR CANDIDATE QUEUE (CLICK TO AUDIT DOSSIER)
                      </span>
                      <span className="font-mono text-[9px] text-concept-ink/40">
                        {applications.filter(a => {
                          if (pipelineFilter === 'sla') return a.slaHoursElapsed > 24;
                          if (pipelineFilter === 'revision') return a.status === 'needs_revision' || a.status === 'info_requested';
                          if (pipelineFilter === 'id_exceptions') return hasVerificationException(a);
                          if (pipelineFilter === 'all_apps') return true;
                          return a.status === 'pending_approval' || a.status === 'onboarding';
                        }).length} applicants showing
                      </span>
                    </div>

                    {applications.filter(a => {
                      if (pipelineFilter === 'sla') return a.slaHoursElapsed > 24 && (a.status === 'pending_approval' || a.status === 'onboarding');
                      if (pipelineFilter === 'revision') return a.status === 'needs_revision' || a.status === 'info_requested';
                      if (pipelineFilter === 'id_exceptions') return hasVerificationException(a);
                      if (pipelineFilter === 'all_apps') return true;
                      return a.status === 'pending_approval' || a.status === 'onboarding';
                    }).length === 0 ? (
                      <div className="py-16 text-center space-y-3 font-sans">
                        <CheckCircle2 className="w-12 h-12 text-emerald-500/40 mx-auto" />
                        <h4 className="font-heading font-bold text-base text-concept-deep">Queue Cleared</h4>
                        <p className="text-xs text-concept-ink/60 max-w-sm mx-auto">
                          All onboarding candidate dossiers have been processed. Use the <b>All</b> filter above to view approved profiles, promote to Grade A, or adjust settings.
                        </p>
                        <button
                          onClick={() => showTeacherQueue('all')}
                          className="mt-3 py-2 px-5 max-sm:min-h-[44px] max-sm:inline-flex max-sm:items-center bg-concept-green text-white rounded-full font-mono text-[10px] uppercase tracking-wider font-bold hover:bg-concept-deep/90 transition-all"
                        >
                          View All {applications.length} Registered Teachers →
                        </button>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {applications.filter(a => {
                          if (pipelineFilter === 'sla') return a.slaHoursElapsed > 24 && (a.status === 'pending_approval' || a.status === 'onboarding');
                          if (pipelineFilter === 'revision') return a.status === 'needs_revision' || a.status === 'info_requested';
                          if (pipelineFilter === 'id_exceptions') return hasVerificationException(a);
                          if (pipelineFilter === 'all_apps') return true;
                          return a.status === 'pending_approval' || a.status === 'onboarding';
                        }).map(app => {
                          const isPending = app.status === 'pending_approval' || app.status === 'onboarding';
                          const isRevision = app.status === 'needs_revision' || app.status === 'info_requested';
                          const isVerified = app.verified || app.status === 'verified';
                          
                          return (
                            <div 
                              key={app.uid || app.id}
                              onClick={() => handleSelectApp(app)}
                              className={`border rounded-2xl p-4 flex justify-between items-center gap-4 cursor-pointer transition-all duration-300 hover-lift ${
                                selectedApp?.uid === app.uid 
                                  ? 'border-concept-green bg-concept-gold/5 ring-2 ring-concept-green/20'
                                  : 'border-concept-deep/10 bg-concept-mist/10 hover:border-concept-deep/30'
                              }`}
                            >
                              <div className="flex items-center gap-3 min-w-0">
                                <img 
                                  src={getTeacherAvatar(app.avatar, app.name)} 
                                  alt={app.name || 'Tutor'} 
                                  className="w-12 h-12 rounded-full object-cover object-top border border-concept-deep/15 shrink-0"
                                  onError={handleAvatarError(app.name)}
                                />
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2">
                                    <h4 className="font-heading font-bold text-sm text-concept-deep truncate">{app.name}</h4>
                                    {app.username && (
                                      <span className="font-mono text-[9px] text-concept-ink/40 hidden sm:inline">@{app.username}</span>
                                    )}
                                  </div>
                                  <span className="font-mono text-[9px] text-concept-ink/60 block mt-0.5 uppercase">
                                    {app.location} · {formatCurrency(convertMinor(app.rate, selectedCurrency), selectedCurrency)}/hr
                                  </span>
                                  {app.subjects && app.subjects.length > 0 && (
                                    <div className="flex flex-wrap gap-1 mt-1">
                                      {app.subjects.slice(0, 2).map((s, idx) => (
                                        <span key={idx} className="font-mono text-[8px] bg-concept-green/5 text-concept-deep px-1.5 py-0.5 rounded">
                                          {s}
                                        </span>
                                      ))}
                                      {app.subjects.length > 2 && (
                                        <span className="font-mono text-[8px] text-concept-ink/40">+{app.subjects.length - 2}</span>
                                      )}
                                    </div>
                                  )}
                                </div>
                              </div>

                              <div className="flex flex-col items-end gap-1.5 shrink-0">
                                <span className={`font-mono text-[9px] font-bold py-0.5 px-2.5 rounded-full border uppercase tracking-wider ${
                                  isPending
                                    ? 'bg-amber-50 border-amber-200 text-amber-800'
                                    : isRevision
                                    ? 'bg-purple-50 border-purple-200 text-purple-800'
                                    : isVerified
                                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                                    : 'bg-concept-green/5 border-concept-deep/10 text-concept-deep'
                                }`}>
                                  {isPending ? 'Pending Audit' : isRevision ? 'Revision Req' : isVerified ? 'Verified' : app.status}
                                </span>

                                <span className="font-mono text-[8px] font-bold py-0.5 px-2 rounded border uppercase bg-concept-green/5 border-concept-deep/10 text-concept-deep/70">
                                  {app.submittedTime || `${app.slaHoursElapsed || 1}h ago`}
                                </span>

                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>

                {/* Right column Application detail expansion */}
                <div className="lg:col-span-5">
                  {selectedApp ? (
                    <div className="bg-white border border-concept-deep/10 rounded-[2.5rem] p-6 shadow-sm space-y-6 animate-fade-up">
                      <div>
                        <div className="flex justify-between items-start mb-2">
                          <span className="font-mono text-2xs uppercase tracking-widest text-concept-green font-bold block">
                            EDUCATOR DOSSIER AUDIT
                          </span>
                          <span className="font-mono text-[8px] font-bold text-concept-ink/60 uppercase tracking-widest">
                            Submitted: {selectedApp.submittedTime || `${selectedApp.slaHoursElapsed || 1}h ago`}
                          </span>
                        </div>

                        <div className="flex items-start gap-4 pb-4 border-b border-concept-deep/5">
                          <img 
                            src={getTeacherAvatar(selectedApp.avatar, selectedApp.name)} 
                            alt={selectedApp.name || 'Tutor'} 
                            className="w-16 h-16 rounded-[1.25rem] object-cover object-top border border-concept-deep/10 shrink-0"
                            onError={handleAvatarError(selectedApp.name)}
                          />
                          <div className="min-w-0 flex-1">
                            <h3 className="font-heading font-bold text-lg text-concept-deep leading-tight">{selectedApp.name}</h3>
                            {selectedApp.username && (
                              <p className="font-mono text-[10px] text-concept-ink/50">@{selectedApp.username}</p>
                            )}
                            <p className="font-mono text-[10px] text-concept-green block mt-0.5">{selectedApp.location}</p>
                            <span className="font-sans font-bold text-xs text-concept-ink/80 block mt-1">
                              Hourly Floor: {formatCurrency(convertMinor(selectedApp.rate, selectedCurrency), selectedCurrency)}/hr
                            </span>

                            {/* Direct Contact Links */}
                            <div className="flex flex-wrap items-center gap-2 mt-2 pt-2 border-t border-concept-deep/5">
                              <button
                                type="button"
                                onClick={() => setIsEditingProfile(!isEditingProfile)}
                                className={`inline-flex items-center gap-1 font-mono text-[9px] uppercase font-bold tracking-wider px-2.5 py-1 rounded-full transition-all cursor-pointer ${
                                  isEditingProfile 
                                    ? 'bg-rose-100 text-rose-700 border border-rose-300' 
                                    : 'bg-concept-green text-white hover:bg-concept-deep/90 shadow-sm'
                                }`}
                              >
                                <Edit3 className="w-2.5 h-2.5" />
                                {isEditingProfile ? 'Cancel Edit' : 'Edit Subjects & Profile'}
                              </button>
                              {selectedApp.email && (
                                <a
                                  href={`mailto:${selectedApp.email}`}
                                  className="inline-flex items-center gap-1 font-mono text-[9px] text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 px-2 py-0.5 rounded-full transition-colors"
                                >
                                  <Mail className="w-2.5 h-2.5" /> {selectedApp.email}
                                </a>
                              )}
                              {selectedApp.username && (
                                <a
                                  href={`/teacher/${selectedApp.username}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 font-mono text-[9px] text-concept-deep bg-concept-green/5 hover:bg-concept-deep/10 border border-concept-deep/10 px-2 py-0.5 rounded-full transition-colors"
                                >
                                  <ExternalLink className="w-2.5 h-2.5" /> Public URL
                                </a>
                              )}
                            </div>
                          </div>
                        </div>
                      </div>

                      {/* Contact Teacher — direct email to the signup address
                          + WhatsApp hand-off. The WhatsApp section replaces
                          the old "WhatsApp Direct" chip: with an empty
                          message it is the same open-chat link; with a typed
                          message the text rides along prefilled. It opens in
                          the admin's own WhatsApp — there is no WhatsApp API
                          send behind it. */}
                      <div className="bg-concept-mist/50 border border-concept-deep/15 rounded-2xl p-4 space-y-4 font-sans text-xs shadow-sm">
                        <h5 className="font-heading font-bold text-concept-deep text-xs flex items-center gap-1.5">
                          <Send className="w-3.5 h-3.5 text-concept-green" /> Contact Teacher
                        </h5>

                        {/* Direct email */}
                        <form onSubmit={handleSendTeacherEmail} className="space-y-2">
                          <p className="font-mono text-[9px] uppercase tracking-wider text-concept-ink/50">
                            Email{selectedApp.email
                              ? <> — sends to <span className="text-concept-deep font-bold normal-case tracking-normal">{selectedApp.email}</span></>
                              : ' — no email on file'}
                          </p>
                          {selectedApp.email ? (
                            <>
                              <input
                                type="text"
                                value={teacherEmailSubject}
                                onChange={(e) => setTeacherEmailSubject(e.target.value)}
                                placeholder="Subject"
                                maxLength={200}
                                className="w-full bg-white border border-concept-deep/10 rounded-xl p-2 max-sm:min-h-[44px] focus:outline-none focus:border-concept-green text-xs"
                              />
                              <textarea
                                value={teacherEmailMessage}
                                onChange={(e) => setTeacherEmailMessage(e.target.value)}
                                placeholder="Write your message to this teacher…"
                                rows={4}
                                maxLength={5000}
                                className="w-full bg-white border border-concept-deep/10 rounded-xl p-2 max-sm:min-h-[44px] focus:outline-none focus:border-concept-green text-xs"
                              />
                              {teacherEmailResult && (
                                <p className={`text-[11px] px-3 py-2 rounded-xl border ${teacherEmailResult.ok ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-rose-50 border-rose-200 text-rose-700'}`}>
                                  {teacherEmailResult.text}
                                </p>
                              )}
                              <button
                                type="submit"
                                disabled={teacherEmailSending}
                                className="inline-flex items-center gap-1.5 py-2 px-4 bg-concept-green text-white rounded-full font-mono text-[10px] uppercase font-bold tracking-wider hover:bg-concept-deep/90 transition-all disabled:opacity-50 cursor-pointer"
                              >
                                <Mail className="w-3 h-3" /> {teacherEmailSending ? 'Sending…' : 'Send Email'}
                              </button>
                            </>
                          ) : (
                            <p className="text-[11px] text-concept-ink/60">No email address on file for this teacher — email is unavailable.</p>
                          )}
                        </form>

                        {/* WhatsApp hand-off */}
                        <div className="space-y-2 pt-3 border-t border-concept-deep/10">
                          <p className="font-mono text-[9px] uppercase tracking-wider text-concept-ink/50">
                            WhatsApp{buildWhatsAppLink(selectedApp.whatsapp) ? ` — ${selectedApp.name || 'this teacher'} · ${selectedApp.whatsapp}` : selectedApp.whatsapp ? ' — number on file is not a usable WhatsApp number' : ' — no phone on file'}
                          </p>
                          {buildWhatsAppLink(selectedApp.whatsapp) ? (
                            <>
                              <textarea
                                value={teacherWhatsAppMessage}
                                onChange={(e) => setTeacherWhatsAppMessage(e.target.value)}
                                placeholder="Type a message (optional — leave empty to just open the chat)"
                                rows={3}
                                className="w-full bg-white border border-concept-deep/10 rounded-xl p-2 max-sm:min-h-[44px] focus:outline-none focus:border-concept-green text-xs"
                              />
                              <a
                                href={buildWhatsAppLink(selectedApp.whatsapp, teacherWhatsAppMessage)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1.5 py-2 px-4 bg-emerald-600 text-white rounded-full font-mono text-[10px] uppercase font-bold tracking-wider hover:bg-emerald-700 transition-all"
                              >
                                <Phone className="w-3 h-3" /> {teacherWhatsAppMessage.trim() ? 'Send via WhatsApp' : 'Open WhatsApp Chat'}
                              </a>
                              <p className="text-[10px] text-concept-ink/50">
                                Opens WhatsApp with {selectedApp.name || 'this teacher'} ({selectedApp.whatsapp}){teacherWhatsAppMessage.trim() ? ' and your message prefilled' : ''} — the message sends from your own WhatsApp.
                              </p>
                            </>
                          ) : (
                            <p className="text-[11px] text-concept-ink/60">{selectedApp.whatsapp ? `The number on file (${selectedApp.whatsapp}) is not in a form WhatsApp can open — ask the teacher to correct it to full international format (e.g. +234 803 555 1234).` : 'No phone number on file for this teacher — WhatsApp is unavailable.'}</p>
                          )}
                        </div>
                      </div>

                      {/* Live Educator Profile Editor Form */}
                      {isEditingProfile && (
                        <form onSubmit={handleSaveTeacherProfile} className="bg-concept-mist/50 border-2 border-concept-deep/20 rounded-2xl p-4 space-y-3 font-sans text-xs animate-fade-up shadow-sm">
                          <div className="flex items-center justify-between pb-2 border-b border-concept-deep/10">
                            <h5 className="font-heading font-bold text-concept-deep text-xs flex items-center gap-1.5">
                              <Edit3 className="w-3.5 h-3.5 text-concept-green" /> Edit Educator Profile Details
                            </h5>
                            <span className="font-mono text-[9px] text-concept-ink/50">Admin Exclusive</span>
                          </div>

                          {editSuccessMsg && (
                            <div className="bg-emerald-50 border border-emerald-300 text-emerald-800 text-xs px-3 py-2 rounded-xl flex items-center gap-2 font-mono">
                              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                              <span>{editSuccessMsg}</span>
                            </div>
                          )}

                          <div>
                            <label className="font-mono text-[9px] uppercase font-bold text-concept-ink/60 block mb-1">
                              Educator Full Name
                            </label>
                            <input
                              type="text"
                              value={editForm.name}
                              onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                              required
                              className="w-full bg-white border border-concept-deep/15 rounded-xl px-3 py-2 text-xs text-concept-deep focus:outline-none focus:border-concept-green font-bold"
                            />
                          </div>

                          <div>
                            <label className="font-mono text-[9px] uppercase font-bold text-concept-ink/60 block mb-1">
                              Teaching Subjects (Comma-separated)
                            </label>
                            <input
                              type="text"
                              value={editForm.subjects}
                              onChange={(e) => setEditForm({ ...editForm, subjects: e.target.value })}
                              placeholder="e.g. English Literature, Chemistry, WAEC Preparatory"
                              required
                              className="w-full bg-white border border-concept-deep/15 rounded-xl px-3 py-2 text-xs text-concept-deep focus:outline-none focus:border-concept-green font-mono"
                            />
                            <span className="font-mono text-[8px] text-concept-ink/50 block mt-0.5">
                              Subjects directly control marketplace search and categorization tags.
                            </span>
                          </div>

                          <div>
                            <label className="font-mono text-[9px] uppercase font-bold text-concept-ink/60 block mb-1">
                              Target Curricula (Comma-separated)
                            </label>
                            <input
                              type="text"
                              value={editForm.curricula}
                              onChange={(e) => setEditForm({ ...editForm, curricula: e.target.value })}
                              placeholder="e.g. WAEC, NECO, Cambridge IGCSE, JAMB"
                              className="w-full bg-white border border-concept-deep/15 rounded-xl px-3 py-2 text-xs text-concept-deep focus:outline-none focus:border-concept-green font-mono"
                            />
                          </div>

                          <div>
                            <label className="font-mono text-[9px] uppercase font-bold text-concept-ink/60 block mb-1">
                              Hourly Fee Floor (₦ / hour)
                            </label>
                            <input
                              type="number"
                              value={editForm.rate}
                              onChange={(e) => setEditForm({ ...editForm, rate: e.target.value })}
                              placeholder="e.g. 5000"
                              required
                              min="0"
                              step="1"
                              className="w-full bg-white border border-concept-deep/15 rounded-xl px-3 py-2 text-xs text-concept-deep focus:outline-none focus:border-concept-green font-bold"
                            />
                            <span className="font-mono text-[8px] text-concept-ink/50 block mt-0.5">
                              Saved as {parseInt(editForm.rate, 10) ? `₦${Number(editForm.rate).toLocaleString()}/hr` : '₦0/hr'}
                            </span>
                          </div>

                          <div>
                            <label className="font-mono text-[9px] uppercase font-bold text-concept-ink/60 block mb-1">
                              International Rate ($ / hour, optional)
                            </label>
                            <input
                              type="number"
                              value={editForm.rateUsd}
                              onChange={(e) => setEditForm({ ...editForm, rateUsd: e.target.value })}
                              placeholder="e.g. 20"
                              min="0"
                              step="0.50"
                              className="w-full bg-white border border-concept-deep/15 rounded-xl px-3 py-2 text-xs text-concept-deep focus:outline-none focus:border-concept-green font-bold"
                            />
                            <span className="font-mono text-[8px] text-concept-ink/50 block mt-0.5">
                              {Number(editForm.rateUsd) > 0 ? `Charged to parents outside Nigeria at $${Number(editForm.rateUsd).toLocaleString()}/hr (converted to ₦ at booking)` : 'Not set — international parents pay the ₦ rate'}
                            </span>
                          </div>

                          <div>
                            <label className="font-mono text-[9px] uppercase font-bold text-concept-ink/60 block mb-1">
                              Educator Biography / Background
                            </label>
                            <textarea
                              rows={3}
                              value={editForm.bio}
                              onChange={(e) => setEditForm({ ...editForm, bio: e.target.value })}
                              placeholder="Verified pedagogical background, certifications..."
                              className="w-full bg-white border border-concept-deep/15 rounded-xl p-3 text-xs text-concept-deep focus:outline-none focus:border-concept-green"
                            />
                            <div className="flex items-center justify-between mt-1">
                              <span className="font-mono text-[8px] text-concept-ink/50">
                                Maximum {MAX_BIO_CHARS} characters — the same cap teachers save under.
                              </span>
                              <span className={`font-mono text-[9px] font-bold ${isBioWithinMax(editForm.bio) ? 'text-emerald-700' : 'text-concept-green'}`}>
                                {bioLength(editForm.bio)} / {MAX_BIO_CHARS}
                              </span>
                            </div>
                          </div>

                          <div className="flex items-center gap-2 pt-2">
                            <button
                              type="submit"
                              disabled={editSaving}
                              className="flex-1 py-2 px-3 bg-concept-green hover:bg-concept-deep/90 text-white rounded-xl font-mono text-[10px] uppercase font-bold tracking-wider flex items-center justify-center gap-1.5 transition-all cursor-pointer shadow-sm disabled:opacity-50"
                            >
                              {editSaving ? (
                                <>
                                  <RefreshCw className="w-3 h-3 animate-spin" /> Saving Live...
                                </>
                              ) : (
                                <>
                                  <Save className="w-3 h-3" /> Save Changes
                                </>
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => setIsEditingProfile(false)}
                              className="py-2 px-3 bg-white border border-concept-deep/20 text-concept-deep hover:bg-concept-deep/5 rounded-xl font-mono text-[10px] uppercase font-bold tracking-wider transition-all"
                            >
                              Cancel
                            </button>
                          </div>
                        </form>
                      )}

                      {/* Vetting pre-checks — every value below is computed
                          for real from this application and the account
                          lists (see utils/vettingPrechecks.js). Checks that
                          cannot be computed honestly are not shown at all. */}
                      {selectedAppPrechecks && (
                        <div className="bg-concept-mist/30 border border-concept-deep/10 rounded-2xl p-4 space-y-3 font-sans text-xs">
                          <h5 className="font-heading font-bold text-concept-deep uppercase tracking-wider text-[10px] flex items-center gap-1.5">
                            <Shield className="w-4 h-4 text-concept-green" /> Application Pre-checks
                          </h5>
                          <div className="grid grid-cols-2 gap-2 text-center text-[10px]">
                            <div className="bg-white border border-concept-deep/5 rounded-xl p-2.5 shadow-sm">
                              <span className="text-[8px] font-mono text-concept-ink/50 uppercase block">Bio Length</span>
                              <span className={`font-mono font-bold block mt-1 text-sm ${
                                selectedAppPrechecks.bio.meetsMinimum ? 'text-emerald-600' : 'text-concept-green'
                              }`}>{selectedAppPrechecks.bio.chars} chars</span>
                              <span className="text-[8px] font-mono text-concept-ink/40 block">
                                {selectedAppPrechecks.bio.meetsMinimum ? `Meets the ${selectedAppPrechecks.bio.minChars}-char minimum` : `Below the ${selectedAppPrechecks.bio.minChars}-char minimum`}
                              </span>
                            </div>
                            <div className="bg-white border border-concept-deep/5 rounded-xl p-2.5 shadow-sm">
                              <span className="text-[8px] font-mono text-concept-ink/50 uppercase block">Duplicate Signals</span>
                              <span className={`font-mono font-bold block mt-1 text-sm ${
                                selectedAppPrechecks.duplicates.length === 0 ? 'text-emerald-600' : 'text-concept-green'
                              }`}>{selectedAppPrechecks.duplicates.length === 0 ? 'None found' : `${selectedAppPrechecks.duplicates.length} match${selectedAppPrechecks.duplicates.length === 1 ? '' : 'es'}`}</span>
                            </div>
                          </div>
                          {selectedAppPrechecks.duplicates.length > 0 && (
                            <ul className="text-[10px] text-concept-green font-semibold space-y-0.5">
                              {selectedAppPrechecks.duplicates.map((d, i) => (
                                <li key={i}>⚠ {d.detail}</li>
                              ))}
                            </ul>
                          )}
                          <p className="text-[9px] text-concept-ink/45">
                            Computed from this application and the loaded account lists.
                          </p>
                        </div>
                      )}

                      {/* Bio & Details */}
                      <div className="space-y-4 font-sans text-xs">
                        <div>
                          <h5 className="font-heading font-bold text-concept-deep uppercase tracking-wider text-[10px] mb-1">Tutor Biography</h5>
                          <p className="text-concept-ink/80 leading-relaxed italic bg-concept-mist/20 p-3 rounded-xl border border-concept-deep/5 text-xs">
                            "{selectedApp.bio || 'Educator committed to African student excellence.'}"
                          </p>
                        </div>

                        {/* Subject & Curricula tags */}
                        {selectedApp.subjects && selectedApp.subjects.length > 0 && (
                          <div>
                            <h5 className="font-heading font-bold text-concept-deep uppercase tracking-wider text-[10px] mb-1.5">Subjects & Curricula</h5>
                            <div className="flex flex-wrap gap-1.5">
                              {selectedApp.subjects.map((sub, i) => (
                                <span key={i} className="font-mono text-[9px] bg-concept-green/10 text-concept-deep px-2 py-0.5 rounded-full font-bold">
                                  {sub}
                                </span>
                              ))}
                              {(selectedApp.curricula || []).map((curr, i) => (
                                <span key={i} className="font-mono text-[9px] bg-concept-gold/10 text-concept-green px-2 py-0.5 rounded-full font-bold">
                                  {curr}
                                </span>
                              ))}
                            </div>
                          </div>
                        )}

                        {/* Teacher vetting card — social/professional
                            profiles and the grade criteria. The uploaded-
                            documents dossier that used to head this card
                            was retired on Emmanuel's instruction (5 Dec
                            2026): the new application collects no document
                            uploads, so listing them branded every teacher
                            as missing documents for a step that no longer
                            exists. Stored document fields on the
                            record are untouched. */}
                        <div className="bg-concept-green/5 border border-concept-deep/10 rounded-2xl p-4 space-y-3">
                          {/* Social / professional profiles for vetting */}
                          <div className="pt-1">
                            <span className="text-[9px] uppercase font-bold text-concept-ink/50 block mb-1">Social / Professional Profiles</span>
                            {Object.keys(normaliseSocialLinks(selectedApp)).length === 0 ? (
                              <span className="font-mono text-[10px] font-bold text-red-700 bg-red-50 border border-red-200 rounded-full px-2 py-0.5">None provided — at least one is required</span>
                            ) : (
                              <div className="flex flex-wrap gap-2">
                                {Object.entries(normaliseSocialLinks(selectedApp)).map(([key, url]) => {
                                  const href = socialLinkHref(url);
                                  const label = `${SOCIAL_NETWORKS.find(n => n.key === key)?.label || key}: ${url}`;
                                  return href ? (
                                    <a key={key} href={href} target="_blank" rel="noopener noreferrer" className="font-mono text-[11px] text-concept-green font-bold hover:underline">{label} ↗</a>
                                  ) : (
                                    <span key={key} className="font-mono text-[11px] text-concept-green font-bold hover:underline">{label}</span>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                          {/* Grade criteria — the WHY, identical to what teacher + parents see */}
                          <div className="pt-2 border-t border-concept-deep/10">
                            <span className="text-[9px] uppercase font-bold text-concept-ink/50 block mb-1.5">Teacher Grade & Criteria</span>
                            <div className="mb-2"><TeacherGradeBadge teacher={selectedApp} showWhy={false} /></div>
                            <GradeCriteriaList teacher={selectedApp} />
                          </div>
                        </div>
                      </div>

                      {/* Academy Certification — shown only when this
                          teacher's record says they are Academy certified.
                          Viewing/downloading the certificate is an admin
                          function: the document itself is fetched from the
                          admin-only certificate endpoint, which re-verifies
                          certification from the server's academy_progress
                          records before issuing anything. */}
                      {selectedApp.academyCompleted && (
                        <div className="bg-concept-green/5 border border-concept-deep/10 rounded-2xl p-4 space-y-3">
                          <h5 className="font-heading font-bold text-concept-deep uppercase tracking-wider text-[10px] flex items-center gap-1.5">
                            <Award className="w-4 h-4 text-concept-green" /> Academy Certification
                          </h5>
                          <p className="font-sans text-[11px] text-concept-ink/75 leading-relaxed">
                            This teacher has completed the EduVista Teacher Academy
                            {selectedApp.academyCompletedAt
                              ? ` — completed on ${new Date(selectedApp.academyCompletedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}`
                              : ''}
                            . Certificates are issued by the administration team:
                          </p>
                          {certError && (
                            <p role="alert" className="font-sans text-[11px] font-bold text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                              {certError}
                            </p>
                          )}
                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              onClick={() => openCertificate(selectedApp)}
                              disabled={certLoading}
                              className="inline-flex items-center gap-1.5 py-2 px-4 bg-white border border-concept-deep/20 text-concept-deep hover:bg-concept-deep/5 rounded-full font-mono text-[10px] uppercase font-bold tracking-wider transition-all disabled:opacity-50"
                            >
                              <Eye className="w-3.5 h-3.5" /> View Certificate
                            </button>
                            <button
                              type="button"
                              onClick={() => openCertificate(selectedApp, { download: true })}
                              disabled={certLoading}
                              className="inline-flex items-center gap-1.5 py-2 px-4 bg-concept-green text-white hover:bg-concept-deep/90 rounded-full font-mono text-[10px] uppercase font-bold tracking-wider transition-all disabled:opacity-50"
                            >
                              <Download className="w-3.5 h-3.5" /> Download Certificate PDF
                            </button>
                          </div>
                        </div>
                      )}

                      {/* Video introduction — SAME shared player parents use,
                          so "admin can see it but parents can't" cannot recur. */}
                      <div>
                        <h5 className="font-heading font-bold text-concept-deep uppercase tracking-wider text-[10px] mb-2 flex items-center gap-1">
                          <Video className="w-4 h-4 text-concept-green" /> Video Introduction Material
                        </h5>
                        {/* State label: the player below plays the
                            RESOLVED intro video — the playable mirror,
                            or the application's submitted upload/YouTube
                            link when the mirror was never written
                            (Modesayo, 28 Dec 2026: a submitted
                            Cloudinary upload counted toward the stage
                            yet showed as no video here). Say which
                            source is playing, so a playing video beside
                            an outstanding stage never reads as a
                            contradiction. */}
                        {selectedAppVideoUrl && selectedAppVideoUrl === String(selectedApp.introVideoUploadUrl || '').trim() ? (
                          <p className="font-sans text-[10px] font-bold text-emerald-700 mb-2">Uploaded intro video — the file this application counts.</p>
                        ) : isYouTubeVideoUrl(selectedApp.introVideoYoutubeUrl) && selectedAppVideoUrl === String(selectedApp.introVideoYoutubeUrl || '').trim() ? (
                          <p className="font-sans text-[10px] font-bold text-emerald-700 mb-2">YouTube intro video — the link this application counts.</p>
                        ) : isYouTubeVideoUrl(selectedAppVideoUrl) ? (
                          <p className="font-sans text-[10px] font-bold text-concept-green mb-2">YouTube video saved on the profile — the application video itself is still outstanding.</p>
                        ) : selectedAppVideoUrl ? (
                          <p className="font-sans text-[10px] font-bold text-concept-green mb-2">Uploaded video (legacy) — application video still outstanding.</p>
                        ) : null}
                        {selectedAppVideoUrl ? (
                          <TeacherVideoPlayer videoUrl={selectedAppVideoUrl} teacherName={selectedApp.name} />
                        ) : (
                          <div className="py-4 text-center font-sans text-concept-ink/40 text-[10px] border border-dashed border-concept-deep/20 rounded-2xl bg-concept-mist/10">
                            Candidate did not submit an intro video link.
                          </div>
                        )}
                      </div>

                      {/* FULL SUBMITTED APPLICATION — every field, by stage
                          (Emmanuel, 16 Dec 2026): vetting must show all
                          submitted info; empty = Not submitted. */}
                      <div className="space-y-3">
                        <h5 className="font-heading font-bold text-concept-deep uppercase tracking-wider text-[10px]">Full Submitted Application</h5>
                        {buildAdminVettingSections(selectedApp).map(section => (
                          <div key={section.key} className="bg-white border border-concept-deep/10 rounded-2xl p-3 space-y-2">
                            <span className="font-mono text-[9px] uppercase tracking-wider text-concept-ink/50 font-bold block">{section.title}</span>
                            {section.rows.map(([label, value]) => (
                              <div key={label} className="text-[11px] font-sans break-words">
                                <span className="font-bold text-concept-deep">{label}: </span>
                                <span className={value === 'Not submitted' ? 'text-red-700 font-semibold' : 'text-concept-ink/85'}>{value}</span>
                              </div>
                            ))}
                          </div>
                        ))}
                      </div>

                      {/* APPLICATION PROGRESS — the staged application's
                          own stages (5 Dec 2026 model): which are complete
                          and which are outstanding, derived server-side
                          rules via the shared module. */}
                      {(() => {
                        const progress = getApplicationProgress(selectedApp);
                        return (
                          <div className="pt-4 border-t border-concept-deep/10">
                            <span className="font-mono text-[9px] uppercase tracking-wider text-concept-ink/50 block font-bold mb-2">
                              APPLICATION PROGRESS — {progress.percent}% COMPLETE{progress.complete ? ' · READY TO FEATURE' : ''}
                            </span>
                            <ul className="space-y-1.5">
                              {progress.stages.map(s => (
                                <li key={s.key} className="flex items-start gap-2 text-[11px] font-sans">
                                  <span aria-hidden="true" className={s.met ? 'text-emerald-600 font-bold' : 'text-concept-green font-bold'}>{s.met ? '✓' : '○'}</span>
                                  <span className="text-concept-ink/85"><b>{s.label}</b> — {s.met ? 'complete' : 'outstanding'}</span>
                                </li>
                              ))}
                            </ul>
                            {selectedApp.applicationFunnel && (
                              <p className="text-[10px] font-sans text-concept-ink/70 mt-2">
                                Funnel: last step {selectedApp.applicationFunnel.lastStep || '—'} · {selectedApp.applicationFunnel.lastEvent || ''} · validation errors {selectedApp.applicationFunnel.validationErrors || 0} · upload failures {selectedApp.applicationFunnel.uploadFailures || 0} · autosaves {selectedApp.applicationFunnel.autosaves || 0}{selectedApp.applicationAutosavedAt ? ` · last saved ${new Date(selectedApp.applicationAutosavedAt).toLocaleString()}` : ''}
                              </p>
                            )}
                            <p className="text-[10px] font-sans text-concept-ink/55 mt-2">
                              Grade is derived, never assigned: complete application = Grade B; + Academy course = Grade A. Only complete, approved applications earn a grade; the 22 re-registration-cohort teachers are relisted while they complete (7 Dec 2026) and show as Application Incomplete until they finish.
                            </p>
                          </div>
                        );
                      })()}

                      {/* APPLICATION DECISION SUITE — one approval (5 Dec
                          2026): grades are derived from the record, so
                          there are no tier buttons anymore. */}
                      <div className="space-y-3 pt-4 border-t border-concept-deep/10">
                        <span className="font-mono text-[9px] uppercase tracking-wider text-concept-ink/50 block font-bold">
                          APPLICATION DECISION
                        </span>

                        <div className="grid grid-cols-1 gap-2.5">
                          <button
                            onClick={() => handleRespond(selectedApp.uid, 'Approve')}
                            disabled={loading}
                            className="w-full btn-magnetic py-3 px-4 bg-concept-green hover:bg-concept-deep/95 text-white rounded-2xl font-sans font-bold text-xs uppercase tracking-wider flex items-center justify-between shadow-md transition-all"
                          >
                            <span className="flex items-center gap-2">
                              <ShieldCheck className="w-4 h-4 text-emerald-300" />
                              <span>🛡️ Approve Application</span>
                            </span>
                            <span className="font-mono text-[9px] bg-white/10 px-2 py-0.5 rounded text-white/80 font-normal">
                              Grade follows the record
                            </span>
                          </button>
                        </div>

                        {/* Secondary Actions: Request Revision & Reject */}
                        <div className="flex gap-2.5 pt-1">
                          <button
                            onClick={() => handleRequestMoreInfo(selectedApp.uid)}
                            disabled={loading}
                            className="flex-1 py-2.5 px-3 bg-concept-mist border border-concept-deep/20 hover:bg-concept-deep/10 text-concept-deep rounded-xl font-mono font-bold text-[10px] uppercase tracking-wider flex items-center justify-center gap-1.5 transition-all"
                          >
                            <RefreshCw className="w-3.5 h-3.5" /> Request Revisions
                          </button>
                          <button
                            onClick={() => handleRespond(selectedApp.uid, 'Reject')}
                            disabled={loading}
                            className="flex-1 py-2.5 px-3 border border-rose-300 hover:bg-rose-50 text-rose-700 rounded-xl font-mono font-bold text-[10px] uppercase tracking-wider flex items-center justify-center gap-1.5 transition-all"
                          >
                            <UserX className="w-3.5 h-3.5" /> Reject Application
                          </button>
                        </div>

                        {/* Already verified status indicator & suspend toggle */}
                        {selectedApp.verified && (
                          <div className="pt-2 flex items-center justify-between text-xs font-sans">
                            <span className="text-emerald-700 font-bold flex items-center gap-1">
                              <CheckCircle2 className="w-3.5 h-3.5" /> Currently Active & Verified
                            </span>
                            <button
                              onClick={() => handleRespond(selectedApp.uid, selectedApp.status === 'suspended' ? 'Activate' : 'Suspend')}
                              className="font-mono text-[9px] uppercase tracking-wider text-rose-600 hover:underline font-bold"
                            >
                              {selectedApp.status === 'suspended' ? 'Reactivate Profile' : 'Suspend Profile'}
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="bg-concept-green/5 border border-dashed border-concept-deep/20 rounded-[2.5rem] p-12 text-center font-sans text-concept-ink/40 text-xs flex flex-col items-center justify-center h-80">
                      <ShieldCheck className="w-10 h-10 text-concept-deep/30 mb-3" />
                      <span className="max-w-xs">Select any teacher candidate from the left queue to audit their credentials, check documents, verify identity, and trigger 1-click tier elevation.</span>
                    </div>
                  )}
                </div>

              </div>
            </div>
          )}

          {/* VIEW 2: ALL REGISTERED TEACHERS DIRECTORY */}
          {teacherViewMode === 'directory' && (
            <div className="space-y-6 animate-fade-up">
              {/* Directory Search & Tier Filters Bar */}
              <div className="bg-white border border-concept-deep/10 rounded-[2rem] p-6 shadow-sm space-y-4">
                <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-4">
                  {/* Search input */}
                  <div className="relative flex-1">
                    <Search className="w-4 h-4 text-concept-ink/40 absolute left-4 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={directorySearch}
                      onChange={(e) => setDirectorySearch(e.target.value)}
                      placeholder="Search teachers by name, @username, subject, curriculum, or email..."
                      className="w-full bg-concept-mist/30 border border-concept-deep/10 rounded-2xl pl-11 pr-4 py-3 text-xs text-concept-deep placeholder:text-concept-ink/40 focus:outline-none focus:border-concept-green transition-all"
                    />
                    {directorySearch && (
                      <button 
                        onClick={() => setDirectorySearch('')} 
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-concept-ink/40 hover:text-concept-deep font-mono text-xs"
                      >
                        ✕
                      </button>
                    )}
                  </div>

                  {/* Quick summary stats pill */}
                  <div className="flex items-center gap-2 font-mono text-[10px] text-concept-ink/60 self-center">
                    <span className="bg-concept-green/5 px-3 py-1.5 rounded-full border border-concept-deep/10">
                      Total: <b className="text-concept-deep">{applications.length}</b> Educators
                    </span>
                  </div>
                </div>

                {/* Filter Pills */}
                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-concept-deep/5">
                  {[
                    { id: 'all', label: `All Grades (${applications.length})` },
                    { id: 'grade_a', label: `👑 Grade A (${applications.filter(a => a.tier === 'Grade A').length})` },
                    { id: 'grade_b', label: `🛡️ Grade B (${applications.filter(a => a.tier === 'Grade B').length})` },
                    { id: 'incomplete', label: `○ Incomplete (${applications.filter(a => a.tier === 'Incomplete').length})` }
                  ].map(tab => (
                    <button
                      key={tab.id}
                      onClick={() => setDirectoryFilter(tab.id)}
                      className={`py-1.5 px-3.5 rounded-full font-mono text-[10px] font-bold uppercase tracking-wider transition-all border ${
                        directoryFilter === tab.id
                          ? 'bg-concept-green text-white border-concept-deep shadow-sm'
                          : 'bg-white text-concept-deep/70 border-concept-deep/10 hover:border-concept-deep/30'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Teachers Grid */}
              {(() => {
                const filtered = applications.filter(t => {
                  if (directorySearch) {
                    const q = directorySearch.toLowerCase().trim();
                    const matchName = (t.name || '').toLowerCase().includes(q);
                    const matchUser = (t.username || '').toLowerCase().includes(q);
                    const matchEmail = (t.email || '').toLowerCase().includes(q);
                    const matchLocation = (t.location || '').toLowerCase().includes(q);
                    const matchSubs = (t.subjects || []).some(s => s.toLowerCase().includes(q));
                    const matchCurrs = (t.curricula || []).some(c => c.toLowerCase().includes(q));
                    if (!matchName && !matchUser && !matchEmail && !matchLocation && !matchSubs && !matchCurrs) {
                      return false;
                    }
                  }

                  if (teacherStatusFilter === 'approved' && !(t.verified || t.status === 'verified')) {
                    return false;
                  }

                  if (directoryFilter === 'grade_a') {
                    return t.tier === 'Grade A';
                  }
                  if (directoryFilter === 'grade_b') {
                    return t.tier === 'Grade B';
                  }
                  if (directoryFilter === 'pending') {
                    return t.status === 'pending_approval' || t.status === 'onboarding';
                  }
                  if (directoryFilter === 'incomplete') {
                    return t.tier === 'Incomplete';
                  }
                  return true;
                });

                if (filtered.length === 0) {
                  return (
                    <div className="bg-white border border-concept-deep/10 rounded-[2.5rem] p-16 text-center space-y-3 font-sans">
                      <Search className="w-10 h-10 text-concept-ink/30 mx-auto" />
                      <h4 className="font-heading font-bold text-base text-concept-deep">No educators found</h4>
                      <p className="text-xs text-concept-ink/60 max-w-sm mx-auto">
                        No teachers matched your search query or filter. Try clearing the search or switching filters.
                      </p>
                      <button
                        onClick={() => { setDirectorySearch(''); setDirectoryFilter('all'); setTeacherStatusFilter('all'); }}
                        className="mt-2 py-2 px-4 bg-concept-green text-white rounded-full font-mono text-[10px] uppercase font-bold"
                      >
                        Reset All Filters
                      </button>
                    </div>
                  );
                }

                return (
                  <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
                    {filtered.map(teacher => {
                      const teacherGrade = getTeacherGrade(teacher).grade;
                      const isGradeA = teacherGrade === 'Grade A';
                      const isPending = teacher.status === 'pending_approval' || teacher.status === 'onboarding';
                      const isSuspended = teacher.status === 'suspended';

                      return (
                        <div
                          key={teacher.uid || teacher.id}
                          className="bg-white border border-concept-deep/10 hover:border-concept-green/40 rounded-[2rem] p-6 shadow-sm hover:shadow-md transition-all flex flex-col justify-between space-y-5"
                        >
                          {/* Card Header */}
                          <div>
                            <div className="flex items-start justify-between gap-3 mb-3">
                              <div className="flex items-center gap-3">
                                <div className="relative shrink-0">
                                  <img
                                    src={getTeacherAvatar(teacher.avatar, teacher.name)}
                                    alt={teacher.name}
                                    className="w-14 h-14 min-w-[3.5rem] rounded-full object-cover object-top border-2 border-concept-deep/10 shrink-0"
                                    onError={handleAvatarError(teacher.name)}
                                  />
                                  <span className={`absolute bottom-0 right-0 w-3.5 h-3.5 rounded-full border-2 border-white ${
                                    isSuspended ? 'bg-rose-500' : isPending ? 'bg-amber-400' : 'bg-emerald-500'
                                  }`} />
                                </div>
                                <div>
                                  <h4 className="font-heading font-bold text-base text-concept-deep leading-tight">{teacher.name}</h4>
                                  {teacher.username && (
                                    <span className="font-mono text-[10px] text-concept-ink/50 block mt-0.5">@{teacher.username}</span>
                                  )}
                                  <span className="font-mono text-[9px] text-concept-green block mt-0.5">
                                    {teacher.location} · {formatCurrency(convertMinor(teacher.rate, selectedCurrency), selectedCurrency)}/hr
                                  </span>
                                </div>
                              </div>

                              {/* Tier Badge */}
                              <span className={`font-mono text-[9px] font-bold py-1 px-2.5 rounded-full border uppercase tracking-wider shrink-0 ${
                                isGradeA 
                                  ? 'bg-amber-50 border-amber-300 text-amber-800 shadow-sm'
                                  : isPending
                                  ? 'bg-amber-50 border-amber-200 text-amber-700'
                                  : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                              }`}>
                                {isGradeA ? '👑 Grade A' : isPending ? '⏳ Pending' : teacherGrade === 'Grade B' ? '🛡️ Grade B' : '○ Application Incomplete'}
                              </span>
                            </div>

                            {/* Subjects & Curricula */}
                            {teacher.subjects && teacher.subjects.length > 0 && (
                              <div className="flex flex-wrap gap-1 mt-3">
                                {teacher.subjects.slice(0, 3).map((sub, i) => (
                                  <span key={i} className="font-mono text-[8px] bg-concept-green/5 text-concept-deep px-2 py-0.5 rounded font-medium">
                                    {sub}
                                  </span>
                                ))}
                                {teacher.subjects.length > 3 && (
                                  <span className="font-mono text-[8px] text-concept-ink/40 self-center">
                                    +{teacher.subjects.length - 3} more
                                  </span>
                                )}
                              </div>
                            )}

                            {/* Direct Contact Bar */}
                            <div className="flex flex-wrap items-center gap-2 mt-4 pt-3 border-t border-concept-deep/5">
                              {buildWhatsAppLink(teacher.whatsapp) && (
                                <a
                                  href={buildWhatsAppLink(teacher.whatsapp)}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  title={`WhatsApp ${teacher.name || 'teacher'} — ${teacher.whatsapp}`}
                                  aria-label={`WhatsApp ${teacher.name || 'teacher'} on ${teacher.whatsapp}`}
                                  className="inline-flex items-center gap-1 font-mono text-[9px] text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 px-2 py-0.5 rounded-full transition-colors"
                                >
                                  <Phone className="w-2.5 h-2.5" /> WhatsApp
                                </a>
                              )}
                              {teacher.email && (
                                <a
                                  href={`mailto:${teacher.email}`}
                                  className="inline-flex items-center gap-1 font-mono text-[9px] text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 px-2 py-0.5 rounded-full transition-colors"
                                >
                                  <Mail className="w-2.5 h-2.5" /> {teacher.email}
                                </a>
                              )}
                              {teacher.username && (
                                <a
                                  href={`/teacher/${teacher.username}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 font-mono text-[9px] text-concept-deep bg-concept-green/5 hover:bg-concept-deep/10 border border-concept-deep/10 px-2 py-0.5 rounded-full transition-colors"
                                >
                                  <ExternalLink className="w-2.5 h-2.5" /> Profile ↗
                                </a>
                              )}
                            </div>
                          </div>

                          {/* Action Footer */}
                          <div className="space-y-2 pt-3 border-t border-concept-deep/10">
                            {/* Email Teacher — opens the dossier, whose Contact
                                Teacher composer sends to the signup address */}
                            <button
                              onClick={() => {
                                handleSelectApp(teacher);
                                setTeacherViewMode('pipeline');
                              }}
                              disabled={!teacher.email}
                              title={teacher.email ? `Email ${teacher.email}` : 'No email address on file for this teacher'}
                              className="w-full py-2 px-3 bg-concept-green text-white hover:bg-concept-deep/90 rounded-xl font-mono text-[10px] uppercase font-bold tracking-wider flex items-center justify-center gap-1.5 transition-all disabled:opacity-40 disabled:cursor-not-allowed"
                            >
                              <Mail className="w-3.5 h-3.5" /> {teacher.email ? 'Email Teacher' : 'No Email on File'}
                            </button>

                            {/* Inspect Dossier Button */}
                            <button
                              onClick={() => {
                                handleSelectApp(teacher);
                                setTeacherViewMode('pipeline');
                              }}
                              className="w-full py-2 px-3 bg-concept-mist/60 hover:bg-concept-mist border border-concept-deep/15 text-concept-deep rounded-xl font-mono text-[10px] uppercase font-bold tracking-wider flex items-center justify-center gap-1.5 transition-all"
                            >
                              <Clipboard className="w-3.5 h-3.5" /> Inspect Dossier & Credentials
                            </button>

                            {/* Approval — grades are derived (5 Dec 2026),
                                so there is exactly one approval action. */}
                            <div className="flex gap-2">
                              {isPending && (
                                <button
                                  onClick={() => handleRespond(teacher.uid, 'Approve')}
                                  className="flex-1 py-1.5 bg-concept-green hover:bg-concept-deep/90 text-white rounded-lg font-mono text-[9px] uppercase font-bold tracking-wider"
                                >
                                  Approve Application
                                </button>
                              )}

                              <button
                                onClick={() => handleRespond(teacher.uid, isSuspended ? 'Activate' : 'Suspend')}
                                className={`px-3 py-1.5 rounded-lg font-mono text-[9px] uppercase font-bold tracking-wider border ${
                                  isSuspended
                                    ? 'border-emerald-300 text-emerald-700 hover:bg-emerald-50'
                                    : 'border-rose-200 text-rose-600 hover:bg-rose-50'
                                }`}
                              >
                                {isSuspended ? 'Activate' : 'Suspend'}
                              </button>
                            </div>

                            {/* Public visibility (Emmanuel, 9 Dec 2026):
                                hide is a manual veto over the automatic
                                rule (Grade B/A + approved); show removes
                                only the veto — it never displays an
                                incomplete or unapproved teacher. */}
                            <div className="flex items-center justify-between gap-3 pt-1">
                              <span className="font-mono text-[9px] font-bold uppercase tracking-wider text-concept-deep">
                                {teacher.hiddenByAdmin
                                  ? '🚫 Hidden by admin'
                                  : (teacherGrade && !isPending && !isSuspended)
                                    ? '👁 Publicly visible'
                                    : '👁 Not public — automatic gate'}
                              </span>
                              <button
                                onClick={() => handleToggleVisibility(teacher)}
                                className={`px-3 py-1.5 rounded-lg font-mono text-[9px] uppercase font-bold tracking-wider border ${
                                  teacher.hiddenByAdmin
                                    ? 'border-emerald-300 text-emerald-700 hover:bg-emerald-50'
                                    : 'border-rose-200 text-rose-600 hover:bg-rose-50'
                                }`}
                              >
                                {teacher.hiddenByAdmin ? 'Show' : 'Hide'}
                              </button>
                            </div>

                            <button
                              onClick={() => { setModerateTeacher(teacher); setModerateField('introVideo'); setModerateReason(''); }}
                              className="w-full py-1.5 rounded-lg font-mono text-[9px] uppercase font-bold tracking-wider border border-rose-200 text-rose-600 hover:bg-rose-50"
                            >
                              Remove Detail Below Standard
                            </button>

                            {/* No-show record (Emmanuel, 4 Dec 2026): the
                                strike count is permanent; the pause it
                                triggers at 2 strikes is cleared ONLY
                                here, by reinstatement. */}
                            {(teacher.noShowStrikes > 0 || teacher.bookingsPaused) && (
                              <div className="flex items-center justify-between gap-3 pt-1">
                                <span className="font-mono text-[9px] font-bold uppercase tracking-wider text-rose-700">
                                  {teacher.noShowStrikes || 0} no-show strike{(teacher.noShowStrikes || 0) === 1 ? '' : 's'}{teacher.bookingsPaused ? ' · bookings paused' : ''}
                                </span>
                                {teacher.bookingsPaused && (
                                  <button
                                    onClick={() => handleRespond(teacher.uid, 'ReinstateBookings')}
                                    className="px-3 py-1.5 rounded-lg font-mono text-[9px] uppercase font-bold tracking-wider border border-emerald-300 text-emerald-700 hover:bg-emerald-50"
                                  >
                                    Reinstate Bookings
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                );
              })()}
            </div>
          )}

          {moderateTeacher && (
            <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
              <div className="absolute inset-0 bg-concept-ink/60 backdrop-blur-sm" onClick={() => setModerateTeacher(null)} />
              <div className="relative bg-white border border-concept-deep/20 rounded-[2.5rem] w-full max-w-md p-8 shadow-2xl z-10 font-sans text-xs">
                <h3 className="font-heading font-bold text-base text-concept-deep mb-2">Remove detail — {moderateTeacher.name}</h3>
                <p className="text-concept-ink/70 mb-4 leading-relaxed">The detail is deleted, that application stage reopens incomplete, and the teacher is notified with your reason. Their profile stays hidden from parents until they redo it.</p>
                <label className="font-heading font-bold uppercase tracking-wider text-concept-ink/50 text-[9px] block mb-1">Detail to remove</label>
                <select value={moderateField} onChange={(e) => setModerateField(e.target.value)} className="w-full border border-concept-deep/20 rounded-xl px-3 py-2 mb-4 bg-white">
                  <option value="introVideo">Intro video</option>
                  <option value="photo">Profile photo</option>
                  <option value="bio">Bio</option>
                  <option value="subjects">Subjects</option>
                  <option value="curricula">Curricula</option>
                  <option value="interviewAnswer">Interview answer</option>
                  <option value="qualifications">Qualifications</option>
                  <option value="languages">Languages</option>
                  <option value="location">Tutoring location</option>
                  <option value="availability">Availability</option>
                  <option value="rate">Hourly rate</option>
                </select>
                <label className="font-heading font-bold uppercase tracking-wider text-concept-ink/50 text-[9px] block mb-1">Reason (sent to teacher)</label>
                <textarea value={moderateReason} onChange={(e) => setModerateReason(e.target.value)} rows={3} placeholder="e.g. Video is over 2 minutes and face is not clearly visible" className="w-full border border-concept-deep/20 rounded-xl px-3 py-2 mb-4" />
                <div className="flex gap-2">
                  <button onClick={() => setModerateTeacher(null)} className="flex-1 py-2 rounded-xl border border-concept-deep/20 font-mono text-[10px] uppercase font-bold">Cancel</button>
                  <button onClick={handleModerate} className="flex-1 py-2 rounded-xl bg-rose-600 text-white font-mono text-[10px] uppercase font-bold">Remove Detail</button>
                </div>
              </div>
            </div>
          )}

          {/* REJECT MODAL / REASON DROPDOWN */}
          {showRejectModal && (
            <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
              <div className="absolute inset-0 bg-concept-ink/60 backdrop-blur-sm" onClick={() => setShowRejectModal(false)} />
              <div className="relative bg-white border border-concept-deep/20 rounded-[2.5rem] w-full max-w-md p-8 shadow-2xl z-10 font-sans text-xs">
                <h3 className="font-heading font-bold text-base text-concept-deep mb-4">Reject Applicant Application</h3>
                <p className="text-concept-ink/70 mb-4 leading-relaxed">
                  Please select a structured reason for rejecting <b>{selectedApp?.name}</b>'s verification credentials. This feedback will be sent directly to their inbox.
                </p>

                <div className="space-y-4">
                  <div>
                    <label className="font-heading font-bold uppercase tracking-wider text-concept-ink/50 text-[9px] block mb-1">Rejection Reason</label>
                    <select
                      value={rejectReason}
                      onChange={(e) => setRejectReason(e.target.value)}
                      className="w-full bg-concept-mist/40 border border-concept-deep/10 rounded-xl px-3 py-3 font-medium text-xs focus:outline-none"
                    >
                      <option value="Blurry ID document">Blurry ID document / Government match failure</option>
                      <option value="Unprofessional intro video">Unprofessional introductory video presentation</option>
                      <option value="Incomplete CV details">Incomplete degree credentials or certification seals</option>
                      <option value="Duplicate account matches">Duplicate account detection or policy violation</option>
                    </select>
                  </div>

                  <div className="flex gap-3 pt-4">
                    <button
                      onClick={handleConfirmReject}
                      className="flex-1 py-3 bg-concept-green hover:bg-concept-deep/90 text-white font-bold text-xs uppercase tracking-wider rounded-full"
                    >
                      Confirm Rejection
                    </button>
                    <button
                      onClick={() => setShowRejectModal(false)}
                      className="flex-1 py-3 border border-concept-deep/20 hover:bg-concept-deep/5 text-concept-deep font-bold text-xs uppercase tracking-wider rounded-full"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* SECTION 3: DISPUTES, POLICIES & REFUNDS */}
      {activeSubSection === 'money' && moneyTab === 'disputes' && (
        <div className="space-y-8 animate-fade-up">
          {/* Open Disputes Status bar */}
          <div className="bg-rose-50 border border-rose-200 rounded-3xl p-5 flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
            <div className="flex items-center gap-3">
              <AlertOctagon className="w-8 h-8 text-rose-600 shrink-0 animate-pulse" />
              <div>
                <h4 className="font-heading font-bold text-sm text-concept-deep">Active Dispute Resolution Centre</h4>
                <p className="font-sans text-[11px] text-concept-ink/70">
                  {(() => {
                    const open = disputes.filter(d => !String(d.status).includes('Resolved'));
                    const oldest = oldestWaitLabel(open.map(d => d.createdAt));
                    return `${open.length} open dispute${open.length === 1 ? '' : 's'}${oldest ? ` · ${oldest}` : ''} · ${disputes.length - open.length} resolved. Counts come from the live disputes feed.`;
                  })()}
                </p>
              </div>
            </div>
          </div>

          <div>
            {/* Disputes Management Panel */}
            <div className="bg-white border border-concept-deep/10 rounded-[2.5rem] p-6 shadow-sm space-y-4">
              <div className="flex justify-between items-center flex-wrap gap-4 border-b border-concept-deep/5 pb-3">
                <div>
                  <span className="font-mono text-2xs uppercase tracking-widest text-concept-ink/50 block">OPEN DISPUTES PIPELINE</span>
                  <h3 className="font-heading font-bold text-lg text-concept-deep">Arbitration Cases</h3>
                </div>
              </div>
              
              <div className="space-y-3">
                {disputes.map((dispute) => (
                  <div key={dispute.id} className="border border-concept-deep/10 rounded-2xl p-5 space-y-4 bg-concept-mist/5">
                    <div className="flex justify-between items-start gap-4">
                      <div>
                        <span className="font-mono text-[9px] text-concept-green font-bold block uppercase">{dispute.sessionId}</span>
                        <h4 className="font-heading font-bold text-sm text-concept-deep mt-0.5">Dispute Reason: "{dispute.reason}"</h4>
                        <span className="font-sans text-[11px] text-concept-ink/60 block mt-1">
                          Parent: <b>{dispute.parentName}</b> · Teacher: <b>{dispute.teacherName}</b>
                        </span>
                      </div>
                      <span className={`font-mono text-[8px] uppercase tracking-wider py-0.5 px-2.5 rounded-full border ${
                        dispute.status.includes('Resolved')
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-800 font-bold'
                          : dispute.status.includes('Awaiting')
                          ? 'bg-amber-50 border-amber-200 text-amber-800'
                          : 'bg-rose-50 border-rose-200 text-rose-800 animate-pulse'
                      }`}>
                        {dispute.status}
                      </span>
                    </div>

                    <div className="bg-white border border-concept-deep/5 rounded-xl p-3 space-y-1.5 text-xs font-sans">
                      <div>
                        <span className="text-[8px] font-mono uppercase tracking-widest text-concept-ink/40 block">Server session logs</span>
                        <p className="font-mono font-bold text-[10px] text-concept-deep">{dispute.clockLog}</p>
                      </div>
                      <div className="h-px bg-concept-green/5" />
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div>
                          <span className="text-[8px] font-mono uppercase tracking-widest text-concept-ink/40 block">Parent claim justification</span>
                          <p className="text-concept-ink/80 italic">"{dispute.description}"</p>
                          <span className="font-mono text-[8px] text-concept-ink/45 mt-1 block">Evidence: <a href={dispute.evidenceUrl} target="_blank" rel="noopener noreferrer" className="underline font-bold text-concept-green">{dispute.evidenceUrl}</a></span>
                        </div>
                        <div className="border-l border-concept-deep/5 pl-4">
                          <span className="text-[8px] font-mono uppercase tracking-widest text-concept-ink/40 block">Teacher response defense</span>
                          <p className="text-concept-ink/80 italic">"{dispute.teacherResponse || 'Awaiting tutor formal response.'}"</p>
                          {dispute.teacherEvidenceUrl && (
                            <span className="font-mono text-[8px] text-concept-ink/45 mt-1 block">Evidence: <a href={dispute.teacherEvidenceUrl} target="_blank" rel="noopener noreferrer" className="underline font-bold text-concept-green">{dispute.teacherEvidenceUrl}</a></span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap justify-between items-center gap-4 pt-2 border-t border-concept-deep/5">
                      <div className="flex items-center gap-1.5 font-mono text-[10px] text-concept-ink/50">
                        <FileText className="w-3.5 h-3.5" /> Case Dossier Review Logs (SLA: 48h resolution track)
                      </div>

                      {/* Resolution Notes & Actions */}
                      {!dispute.status.includes('Resolved') && (
                        <div className="w-full space-y-3 pt-2 border-t border-concept-deep/5 text-right">
                          <div className="text-left">
                            <label className="block text-[8px] font-mono uppercase tracking-widest text-concept-ink/50 mb-1">Resolution Justification (Required to resolve)</label>
                            <textarea 
                              rows="1"
                              required
                              placeholder="Type arbitration justification notes sent to both parties..."
                              value={disputeResolutionNotes[dispute.id] || ''}
                              onChange={(e) => setDisputeResolutionNotes({ ...disputeResolutionNotes, [dispute.id]: e.target.value })}
                              className="w-full bg-white border border-concept-deep/10 rounded-lg p-2 text-xs focus:outline-none focus:border-concept-green"
                            />
                          </div>
                          <div className="flex justify-end gap-2">
                            <button 
                              onClick={() => handleResolveDispute(dispute.id, 'Ruled in favor of Parent')}
                              className="bg-concept-green text-white font-mono text-[9px] uppercase font-bold py-1.5 px-3 rounded-lg hover:bg-concept-deep transition-all"
                            >
                              In favor of Parent
                            </button>
                            <button 
                              onClick={() => handleResolveDispute(dispute.id, 'Ruled in favor of Teacher')}
                              className="border border-concept-deep text-concept-deep font-mono text-[9px] uppercase font-bold py-1.5 px-3 rounded-lg hover:bg-concept-deep/5 transition-all"
                            >
                              In favor of Teacher
                            </button>
                            <button 
                              onClick={() => handleResolveDispute(dispute.id, 'Split 50/50')}
                              className="bg-concept-mist border border-concept-deep/10 text-concept-deep font-mono text-[9px] uppercase font-bold py-1.5 px-3 rounded-lg hover:bg-concept-mist/80 transition-all"
                            >
                              Split
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>


          </div>
        </div>
      )}

      {/* SECTION 6: B2B PARTNERS */}
      {activeSubSection === 'tools' && toolsTab === 'b2b' && (
        <div className="space-y-8 animate-fade-up">
          
          {/* Sub-tab selection */}
          <div className="flex border-b border-concept-deep/10 mb-6 gap-6">
            <button
              onClick={() => setB2bSubTab('accounts')}
              className={`pb-2 text-xs font-bold uppercase tracking-wider transition-all border-b-2 ${
                b2bSubTab === 'accounts'
                  ? 'border-concept-deep text-concept-deep'
                  : 'border-transparent text-concept-ink/50 hover:text-concept-deep'
              }`}
            >
              Partnership Accounts
            </button>
            <button
              onClick={() => setB2bSubTab('api_manager')}
              className={`pb-2 text-xs font-bold uppercase tracking-wider transition-all border-b-2 ${
                b2bSubTab === 'api_manager'
                  ? 'border-concept-deep text-concept-deep'
                  : 'border-transparent text-concept-ink/50 hover:text-concept-deep'
              }`}
            >
              School B2B API Manager
            </button>
          </div>

          {b2bSubTab === 'accounts' ? (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
              
              {/* Create & Manage B2B School Accounts */}
              <div className="lg:col-span-7 bg-white border border-concept-deep/10 rounded-[2.5rem] p-6 md:p-8 shadow-sm space-y-6">
                <div>
                  <span className="font-mono text-2xs uppercase tracking-widest text-concept-ink/50 block">CORPORATE PARTNERS</span>
                  <h3 className="font-heading font-bold text-xl text-concept-deep mt-0.5">B2B School Partnerships</h3>
                  <p className="font-sans text-xs text-concept-ink/70 mt-1">
                    Configure contract levels, school renewal alerts, and aggregate progress reporting.
                  </p>
                </div>

                <div className="space-y-4">

                  {b2bSchools.map((sch) => (
                    <div key={sch.id} className="border border-concept-deep/10 rounded-2xl p-5 space-y-3 bg-concept-mist/5">
                      <div className="flex justify-between items-start gap-4">
                        <div>
                          <h4 className="font-heading font-bold text-sm text-concept-deep">{sch.name}</h4>
                          <span className="font-sans text-[11px] text-concept-ink/60 block mt-0.5">
                            Point of Contact: <b>{sch.contact}</b>
                          </span>
                          
                          {/* Contract Renewal Countdown Alert */}
                          {(() => {
                            if (!sch.renewalDate) {
                              return (
                                <span className="font-mono text-[9px] text-concept-ink/40 block mt-1.5">
                                  Renewal: no date on record
                                </span>
                              );
                            }
                            const diffTime = new Date(sch.renewalDate) - new Date();
                            const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
                            if (diffDays <= 30) {
                              return (
                                <div className="bg-amber-50 border border-amber-200 rounded-xl p-2.5 flex items-start gap-2 mt-2 animate-pulse">
                                  <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                                  <div className="text-[9px] text-amber-800 font-mono">
                                    <span className="font-bold uppercase tracking-wider block">CRITICAL RENEWAL ALERT</span>
                                    Contract renewal required in <b>{diffDays} days</b> ({sch.renewalDate}).
                                  </div>
                                </div>
                              );
                            }
                            return (
                              <span className="font-mono text-[9px] text-concept-ink/40 block mt-1.5">
                                Renewal: {sch.renewalDate} (Contract in good standing)
                              </span>
                            );
                          })()}

                          {/* Portal Access Status display (read-only:
                              it reflects the school record's status;
                              the old toggle flipped local state only) */}
                          <div className="flex items-center gap-2 mt-2">
                            <span className="font-mono text-[8px] uppercase tracking-wider text-concept-ink/50">Admin Portal Access:</span>
                            <span className={`font-mono text-[8px] uppercase tracking-widest font-bold py-0.5 px-2 rounded border ${
                              sch.portalAccess
                                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                                : 'bg-rose-50 border-rose-200 text-rose-800'
                            }`}>
                              {sch.portalAccess ? 'Active' : 'Suspended'}
                            </span>
                          </div>
                        </div>

                        <div className="text-right">
                          <span className="font-heading font-bold text-xs text-concept-green block">
                            {formatCurrency(convertMinor(sch.flatFee, selectedCurrency), selectedCurrency)} /mo
                          </span>
                          <span className="font-mono text-[8px] text-concept-ink/50 block uppercase mt-0.5">Flat Monthly Contract</span>
                        </div>
                      </div>

                      <div className="grid grid-cols-3 gap-2 font-mono text-[9px] text-center pt-2 border-t border-concept-deep/5 bg-white rounded-xl p-3 border border-concept-deep/5">
                        <div>
                          <span className="text-concept-ink/50 block">Total Value</span>
                          <span className="font-bold text-concept-deep text-xs">{formatCurrency(convertMinor(sch.contractValue, selectedCurrency), selectedCurrency)}</span>
                        </div>
                        <div>
                          <span className="text-concept-ink/50 block">Student slots</span>
                          <span className="font-bold text-concept-deep text-xs">{sch.studentsCount} / {sch.studentsLimit ?? '—'} accounts</span>
                        </div>
                        <div>
                          <span className="text-concept-ink/50 block">Assigned Teachers</span>
                          <span className="font-bold text-concept-deep text-xs">{sch.teachersCount} Tutors</span>
                        </div>
                      </div>

                      <div className="flex gap-2 items-center justify-end pt-2 flex-wrap">
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* School Partnership Form */}
              <div className="lg:col-span-5 space-y-6">
                
                {/* Add school */}
                <div className="bg-white border border-concept-deep/10 rounded-[2.5rem] p-6 shadow-sm space-y-4">
                  <span className="font-mono text-2xs uppercase tracking-widest text-concept-ink/50 block">REGISTRATION SUITE</span>
                  <h3 className="font-heading font-bold text-lg text-concept-deep">Add School Account</h3>
                  
                  <form onSubmit={handleAddB2bSchool} className="space-y-3 font-sans text-xs">
                    <div>
                      <label className="font-heading font-bold uppercase tracking-wider text-concept-ink/50 text-[9px] block mb-1">School Name</label>
                      <input 
                        type="text" 
                        required 
                        placeholder="e.g. Corona Schools Trust"
                        value={newSchoolName}
                        onChange={(e) => setNewSchoolName(e.target.value)}
                        className="w-full bg-concept-mist/40 border border-concept-deep/10 rounded-xl px-3 py-2.5 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="font-heading font-bold uppercase tracking-wider text-concept-ink/50 text-[9px] block mb-1">Administrative Contact Person</label>
                      <input 
                        type="text" 
                        required 
                        placeholder="e.g. Dr. Alabi"
                        value={newSchoolContact}
                        onChange={(e) => setNewSchoolContact(e.target.value)}
                        className="w-full bg-concept-mist/40 border border-concept-deep/10 rounded-xl px-3 py-2.5 focus:outline-none"
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="font-heading font-bold uppercase tracking-wider text-concept-ink/50 text-[9px] block mb-1">Contract Value (NGN)</label>
                        <input 
                          type="number" 
                          required 
                          placeholder="e.g. 1200000"
                          value={newSchoolContract}
                          onChange={(e) => setNewSchoolContract(e.target.value)}
                          className="w-full bg-concept-mist/40 border border-concept-deep/10 rounded-xl px-3 py-2.5 focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="font-heading font-bold uppercase tracking-wider text-concept-ink/50 text-[9px] block mb-1">Monthly Flat Fee (NGN)</label>
                        <input 
                          type="number" 
                          required 
                          placeholder="e.g. 400000"
                          value={newSchoolFee}
                          onChange={(e) => setNewSchoolFee(e.target.value)}
                          className="w-full bg-concept-mist/40 border border-concept-deep/10 rounded-xl px-3 py-2.5 focus:outline-none"
                        />
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="font-heading font-bold uppercase tracking-wider text-concept-ink/50 text-[9px] block mb-1">Student Accounts Limit</label>
                        <input 
                          type="number" 
                          required 
                          placeholder="e.g. 100"
                          value={newSchoolStudentsLimit}
                          onChange={(e) => setNewSchoolStudentsLimit(e.target.value)}
                          className="w-full bg-concept-mist/40 border border-concept-deep/10 rounded-xl px-3 py-2.5 focus:outline-none"
                        />
                      </div>
                      <div>
                        <label className="font-heading font-bold uppercase tracking-wider text-concept-ink/50 text-[9px] block mb-1">Assigned Teachers</label>
                        <input 
                          type="text" 
                          required 
                          placeholder="e.g. Adebayo, Chioma"
                          value={newSchoolTeachersList}
                          onChange={(e) => setNewSchoolTeachersList(e.target.value)}
                          className="w-full bg-concept-mist/40 border border-concept-deep/10 rounded-xl px-3 py-2.5 focus:outline-none"
                        />
                      </div>
                    </div>
                    <button 
                      type="submit" 
                      className="w-full bg-concept-green hover:bg-concept-deep/95 text-white font-bold text-xs uppercase tracking-wider py-3.5 rounded-full shadow-md transition-colors"
                    >
                      Create School Account
                    </button>
                  </form>
                </div>

                {/* School Reporting Detail Panel */}
                {selectedB2bSchool && (
                  <div className="bg-white border border-concept-deep/10 rounded-[2.5rem] p-6 shadow-sm space-y-4 animate-fade-up">
                    <div className="flex justify-between items-start border-b border-concept-deep/5 pb-2">
                      <span className="font-mono text-2xs uppercase tracking-widest text-concept-ink/50 block">ANONYMISED REPORTING</span>
                      <button onClick={() => setSelectedB2bSchool(null)} className="text-[10px] font-mono text-concept-green font-bold hover:underline">Close</button>
                    </div>
                    <h4 className="font-heading font-bold text-sm text-concept-deep">{selectedB2bSchool.name} Reports</h4>
                    {selectedB2bSchool.reporting ? (
                      <div className="space-y-2 text-xs font-sans text-concept-ink/80">
                        <div className="flex justify-between"><span>Anonymised sessions:</span><b>{selectedB2bSchool.reporting.totalSessions} Sessions</b></div>
                        <div className="flex justify-between"><span>Average student progress:</span><b>{selectedB2bSchool.reporting.avgProgress}</b></div>
                        <div>
                          <span className="block mb-1">Subjects categories used:</span>
                          <div className="flex flex-wrap gap-1.5">
                            {selectedB2bSchool.reporting.subjectsUsed.map(s => (
                              <span key={s} className="bg-concept-green/5 text-concept-deep font-mono text-[9px] px-2 py-0.5 rounded border border-concept-deep/10">{s}</span>
                            ))}
                          </div>
                        </div>
                      </div>
                    ) : (
                      <p className="font-sans text-xs text-concept-ink/60">No report data has been recorded for this school yet.</p>
                    )}
                  </div>
                )}

              </div>

            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start w-full">
              
              {/* API Key Control Center */}
              <div className="lg:col-span-7 bg-white border border-concept-deep/10 rounded-[2.5rem] p-6 md:p-8 shadow-sm space-y-6">
                <div>
                  <span className="font-mono text-2xs uppercase tracking-widest text-concept-ink/50 block">API CONTROLS</span>
                  <h3 className="font-heading font-bold text-xl text-concept-deep mt-0.5">School API Key Management</h3>
                  <p className="font-sans text-xs text-concept-ink/70 mt-1">
                    Issue client authorization tokens and configure server integration levels.
                  </p>
                </div>

                <div className="space-y-4">
                  {b2bSchools.map((sch) => (
                    <div key={sch.id} className="border border-concept-deep/10 rounded-2xl p-5 space-y-3 bg-concept-mist/5">
                      <div className="flex justify-between items-start">
                        <div>
                          <h4 className="font-heading font-bold text-sm text-concept-deep">{sch.name}</h4>
                          <span className="font-mono text-[9px] text-concept-ink/40 block mt-0.5">
                            ID: {sch.id}
                          </span>
                        </div>
                        <div>
                          {sch.apiKeyStatus === 'active' ? (
                            <span className="bg-emerald-50 text-emerald-800 border border-emerald-200 font-mono text-[8px] uppercase tracking-wider px-2 py-0.5 rounded-full font-bold">
                              Active
                            </span>
                          ) : sch.apiKeyStatus === 'revoked' ? (
                            <span className="bg-rose-50 text-rose-800 border border-rose-200 font-mono text-[8px] uppercase tracking-wider px-2 py-0.5 rounded-full font-bold">
                              Revoked
                            </span>
                          ) : (
                            <span className="bg-gray-50 text-gray-500 border border-gray-200 font-mono text-[8px] uppercase tracking-wider px-2 py-0.5 rounded-full font-bold">
                              No Key Issued
                            </span>
                          )}
                        </div>
                      </div>

                      {sch.apiKey ? (
                        <div className="bg-white border border-concept-deep/10 rounded-xl p-3 flex justify-between items-center gap-2">
                          <div className="font-mono text-[10px] text-concept-deep font-bold select-all truncate max-w-[60%]">
                            {sch.apiKeyStatus === 'active' ? sch.apiKey : '••••••••••••••••••••••••'}
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {sch.apiKeyStatus === 'active' && (
                              <button
                                onClick={() => {
                                  navigator.clipboard.writeText(sch.apiKey);
                                  triggerToast("API Key copied to clipboard!");
                                }}
                                className="p-1.5 text-concept-ink/50 hover:text-concept-deep rounded-lg border border-concept-deep/10 hover:bg-concept-mist/30"
                                title="Copy API Key"
                              >
                                <Clipboard className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {sch.apiKeyStatus === 'active' ? (
                              <button
                                onClick={() => handleRevokeApiKey(sch.id)}
                                className="font-mono text-[9px] uppercase tracking-widest text-rose-600 font-bold border border-rose-200 hover:bg-rose-50 px-2 py-1 rounded-lg transition-all"
                              >
                                Revoke Key
                              </button>
                            ) : null}
                          </div>
                        </div>
                      ) : (
                        <div className="flex justify-between items-center bg-concept-mist/20 border border-dashed border-concept-deep/20 rounded-xl p-4 text-center">
                          <span className="font-sans text-[11px] text-concept-ink/50">No API authorization key is active for this school. Key issuance is not available in this console.</span>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {/* API Integration Specifications */}
              <div className="lg:col-span-5 space-y-6 w-full">
                <div className="bg-white border border-concept-deep/10 rounded-[2.5rem] p-6 shadow-sm space-y-4">
                  <span className="font-mono text-2xs uppercase tracking-widest text-concept-ink/50 block">TECHNICAL SPECS</span>
                  <h3 className="font-heading font-bold text-lg text-concept-deep">Integration Endpoints</h3>
                  <p className="font-sans text-xs text-concept-ink/70 font-bold">
                    Integrate EduVista matching and tracking systems directly into your school's LMS/ERP portal using these secure API endpoints.
                  </p>

                  <div className="space-y-4 font-sans text-xs">
                    {/* Endpoint 1 */}
                    <div className="border border-concept-deep/5 rounded-xl p-3 bg-concept-mist/10 space-y-2">
                      <div className="flex items-center gap-2">
                        <span className="bg-emerald-100 text-emerald-800 font-mono text-[9px] font-bold px-1.5 py-0.5 rounded">GET</span>
                        <span className="font-mono text-[10px] font-bold text-concept-deep truncate">/api/b2b/schools/tutors</span>
                      </div>
                      <p className="text-[10px] text-concept-ink/70">
                        Query vetted teachers matching custom subjects and max rate parameters.
                      </p>
                      <div className="bg-concept-green text-white font-mono text-[9px] p-2.5 rounded-lg overflow-x-auto relative group">
                        <code>curl -H "x-b2b-api-key: [API_KEY]" "http://localhost:5000/api/b2b/schools/tutors?subject=Mathematics&maxRate=500000"</code>
                      </div>
                    </div>

                    {/* Endpoint 2 */}
                    <div className="border border-concept-deep/5 rounded-xl p-3 bg-concept-mist/10 space-y-2">
                      <div className="flex items-center gap-2">
                        <span className="bg-blue-100 text-blue-800 font-mono text-[9px] font-bold px-1.5 py-0.5 rounded">POST</span>
                        <span className="font-mono text-[10px] font-bold text-concept-deep truncate">/api/b2b/schools/register-bulk-students</span>
                      </div>
                      <p className="text-[10px] text-concept-ink/70">
                        Programmatically provision parent and student profile accounts.
                      </p>
                      <div className="bg-concept-green text-white font-mono text-[9px] p-2.5 rounded-lg overflow-x-auto relative group">
                        <code>{`curl -X POST -H "x-b2b-api-key: [API_KEY]" -H "Content-Type: application/json" -d '{"students": [{"name": "Adebayo Jnr", "dob": "2013-05-14", "subjects": ["Mathematics"]}]}' "http://localhost:5000/api/b2b/schools/register-bulk-students"`}</code>
                      </div>
                    </div>

                    {/* Endpoint 3 */}
                    <div className="border border-concept-deep/5 rounded-xl p-3 bg-concept-mist/10 space-y-2">
                      <div className="flex items-center gap-2">
                        <span className="bg-emerald-100 text-emerald-800 font-mono text-[9px] font-bold px-1.5 py-0.5 rounded">GET</span>
                        <span className="font-mono text-[10px] font-bold text-concept-deep truncate">/api/b2b/schools/compliance</span>
                      </div>
                      <p className="text-[10px] text-concept-ink/70">
                        Audit student lesson clock sheets, session compliance status, and escrow wallet values.
                      </p>
                      <div className="bg-concept-green text-white font-mono text-[9px] p-2.5 rounded-lg overflow-x-auto relative group">
                        <code>curl -H "x-b2b-api-key: [API_KEY]" "http://localhost:5000/api/b2b/schools/compliance"</code>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

            </div>
          )}
        </div>
      )}

      {/* SECTION 8: EMAILS & NOTIFICATIONS CLIENT */}
      {activeSubSection === 'tools' && toolsTab === 'email' && (
        <div className="space-y-8 animate-fade-up">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            
            {/* Left Panel: Audit Log of Sent Emails */}
            <div className="lg:col-span-7 bg-white border border-concept-deep/10 rounded-[2.5rem] p-6 md:p-8 shadow-sm space-y-6">
              <div>
                <span className="font-mono text-2xs uppercase tracking-widest text-concept-ink/50 block">AUDIT TRAIL LOGS</span>
                <h3 className="font-heading font-bold text-xl text-concept-deep mt-0.5">Sent Transactional Emails</h3>
                <p className="font-sans text-xs text-concept-ink/70 mt-1">
                  Trace and audit all emails generated by billing escrow updates, registrations, and administrative announcements.
                </p>
              </div>

              {/* Search bar and refresh */}
              <div className="flex gap-3">
                <div className="relative flex-1">
                  <input
                    type="text"
                    placeholder="Search logs by recipient or subject..."
                    value={emailSearch}
                    onChange={(e) => setEmailSearch(e.target.value)}
                    className="w-full bg-concept-mist/30 border border-concept-deep/10 rounded-full py-2.5 pl-4 pr-10 max-sm:min-h-[44px] text-xs font-sans text-concept-ink focus:outline-none focus:border-concept-green focus:ring-1 focus:ring-concept-green"
                  />
                </div>
                <button
                  type="button"
                  onClick={fetchEmailData}
                  className="px-4 py-2 max-sm:min-w-[44px] max-sm:min-h-[44px] bg-concept-mist hover:bg-concept-deep/5 border border-concept-deep/10 rounded-full flex items-center justify-center text-concept-deep transition-colors"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${emailLogsLoading ? 'animate-spin' : ''}`} />
                </button>
              </div>

              {/* Scrollable list */}
              <div className="max-h-[300px] sm:max-h-[400px] md:max-h-[500px] overflow-y-auto space-y-3 pr-2 scrollbar-thin">
                {sentEmails.filter(e => 
                  e.to.toLowerCase().includes(emailSearch.toLowerCase()) || 
                  e.subject.toLowerCase().includes(emailSearch.toLowerCase())
                ).length === 0 ? (
                  <div className="py-12 text-center text-concept-ink/40 text-xs font-sans">
                    {emailLogsLoading ? "Loading email records..." : "No email records found matching the search."}
                  </div>
                ) : (
                  sentEmails.filter(e => 
                    e.to.toLowerCase().includes(emailSearch.toLowerCase()) || 
                    e.subject.toLowerCase().includes(emailSearch.toLowerCase())
                  ).map((item) => (
                    <div 
                      key={item.id}
                      onClick={() => setSelectedViewEmail(item)}
                      className={`p-4 rounded-2xl border text-left cursor-pointer transition-all duration-200 hover:shadow-sm hover:border-concept-green/30 ${
                        selectedViewEmail?.id === item.id 
                          ? 'bg-concept-gold/5 border-concept-green' 
                          : 'bg-concept-mist/10 border-concept-deep/5 hover:bg-concept-mist/20'
                      }`}
                    >
                      <div className="flex justify-between items-start gap-2 mb-1">
                        <span className="font-heading text-xs font-bold text-concept-deep">{item.subject}</span>
                        <span className={`font-mono text-[8px] uppercase tracking-wider px-2 py-0.5 rounded-full border ${
                          item.status === 'sent' 
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-800' 
                            : item.status === 'failed' 
                            ? 'bg-rose-50 border-rose-200 text-rose-800'
                            : 'bg-amber-50 border-amber-200 text-amber-800 animate-pulse'
                        }`}>
                          {item.status}
                        </span>
                      </div>
                      <div className="flex justify-between items-center text-[10px] text-concept-ink/60 mt-2 font-mono">
                        <div>
                          To: <span className="font-bold text-concept-deep">{item.to}</span>
                        </div>
                        <div>
                          {new Date(item.sentAt).toLocaleString()}
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Right Panel: Send controls */}
            <div className="lg:col-span-5 space-y-6">
              
              {/* Send Welcome Email */}
              <div className="bg-white border border-concept-deep/10 rounded-[2.5rem] p-6 md:p-8 shadow-sm space-y-4">
                <div>
                  <span className="font-mono text-2xs uppercase tracking-widest text-concept-green font-bold block">SEND WELCOME TEMPLATE</span>
                  <h3 className="font-heading font-bold text-lg text-concept-deep mt-0.5">Welcome Onboarding Email</h3>
                  <p className="font-sans text-xs text-concept-ink/70 mt-1 leading-relaxed">
                    Fire the standard transactional welcome email containing login info, verification links, and system guides to a user.
                  </p>
                </div>

                <form onSubmit={handleSendWelcomeEmail} className="space-y-4 pt-2">
                  <div>
                    <label className="font-heading font-bold text-2xs uppercase tracking-wider text-concept-ink/60 block mb-2">
                      Select Recipient User
                    </label>
                    <select
                      value={selectedUserForWelcome}
                      onChange={(e) => setSelectedUserForWelcome(e.target.value)}
                      className="w-full bg-concept-mist/30 border border-concept-deep/10 rounded-xl py-2 px-3 max-sm:min-h-[44px] text-xs text-concept-ink focus:outline-none focus:border-concept-green"
                    >
                      {platformUsers.length === 0 ? (
                        <option value="">No users found</option>
                      ) : (
                        platformUsers.map(u => (
                          <option key={u.uid} value={u.uid}>
                            {u.displayName} ({u.role}) — {u.email}
                          </option>
                        ))
                      )}
                    </select>
                  </div>

                  <button
                    type="submit"
                    disabled={sendingWelcome || platformUsers.length === 0}
                    className="w-full py-3 bg-concept-green hover:bg-concept-deep/90 text-white font-sans text-2xs font-bold uppercase tracking-wider rounded-full transition-colors flex items-center justify-center gap-2"
                  >
                    {sendingWelcome ? "Sending welcome email..." : "Send Onboarding Email"}
                  </button>
                </form>
              </div>

              {/* Send Broadcast Notification */}
              <div className="bg-white border border-concept-deep/10 rounded-[2.5rem] p-6 md:p-8 shadow-sm space-y-4">
                <div>
                  <span className="font-mono text-2xs uppercase tracking-widest text-concept-green font-bold block">BROADCAST BULLETIN</span>
                  <h3 className="font-heading font-bold text-lg text-concept-deep mt-0.5">System Update & Email Broadcast</h3>
                  <p className="font-sans text-xs text-concept-ink/70 mt-1 leading-relaxed">
                    Creates an in-app notification displayed in the notification bell and triggers a matching administrative email copy to target.
                  </p>
                </div>

                <form onSubmit={handleSendNotification} className="space-y-4 pt-2">
                  <div>
                    <label className="font-heading font-bold text-2xs uppercase tracking-wider text-concept-ink/60 block mb-2">
                      Target Audience
                    </label>
                    <select
                      value={selectedUserForNotif}
                      onChange={(e) => setSelectedUserForNotif(e.target.value)}
                      className="w-full bg-concept-mist/30 border border-concept-deep/10 rounded-xl py-2 px-3 max-sm:min-h-[44px] text-xs text-concept-ink focus:outline-none focus:border-concept-green"
                    >
                      <option value="all">📢 All Users (Global Broadcast)</option>
                      {platformUsers.map(u => (
                        <option key={u.uid} value={u.uid}>
                          👤 {u.displayName} ({u.role}) — {u.email}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="font-heading font-bold text-2xs uppercase tracking-wider text-concept-ink/60 block mb-2">
                      Announcement Title
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. Scheduled Platform Maintenance Window"
                      value={notifTitle}
                      onChange={(e) => setNotifTitle(e.target.value)}
                      className="w-full bg-concept-mist/30 border border-concept-deep/10 rounded-xl py-2 px-3 max-sm:min-h-[44px] text-xs text-concept-ink focus:outline-none focus:border-concept-green"
                    />
                  </div>

                  <div>
                    <label className="font-heading font-bold text-2xs uppercase tracking-wider text-concept-ink/60 block mb-2">
                      Message Content (Body)
                    </label>
                    <textarea
                      placeholder="Enter the broadcast notification message..."
                      rows="4"
                      value={notifBody}
                      onChange={(e) => setNotifBody(e.target.value)}
                      className="w-full bg-concept-mist/30 border border-concept-deep/10 rounded-xl py-2 px-3 text-xs text-concept-ink focus:outline-none focus:border-concept-green font-sans resize-none"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={sendingNotif}
                    className="w-full py-3 bg-concept-green hover:bg-concept-deep/90 text-white font-sans text-2xs font-bold uppercase tracking-wider rounded-full transition-colors flex items-center justify-center gap-2 shadow-md shadow-concept-green/10"
                  >
                    {sendingNotif ? "Broadcasting message..." : "Broadcast Update Now"}
                  </button>
                </form>
              </div>

              {/* Announcement Composer */}
              <div className="bg-white border border-concept-deep/10 rounded-[2.5rem] p-6 md:p-8 shadow-sm space-y-4">
                <div>
                  <span className="font-mono text-2xs uppercase tracking-widest text-concept-green font-bold block">ANNOUNCEMENT BUILDER</span>
                  <h3 className="font-heading font-bold text-lg text-concept-deep mt-0.5">Announce to Teachers & Parents</h3>
                  <p className="font-sans text-xs text-concept-ink/70 mt-1 leading-relaxed">
                    Sends an email and an in-app bell notification to every member of the chosen audience. Fixture and test accounts are always excluded. In the body, <span className="font-mono">{'{firstName}'}</span> and <span className="font-mono">{'{pageUrl}'}</span> are replaced per teacher with their own name and public page link.
                  </p>
                </div>

                <form onSubmit={handleSendAnnouncement} className="space-y-4 pt-2">
                  <div>
                    <label className="font-heading font-bold text-2xs uppercase tracking-wider text-concept-ink/60 block mb-2">
                      Audience
                    </label>
                    <select
                      value={annAudience}
                      onChange={(e) => { setAnnAudience(e.target.value); setAnnResult(null); }}
                      className="w-full bg-concept-mist/30 border border-concept-deep/10 rounded-xl py-2 px-3 max-sm:min-h-[44px] text-xs text-concept-ink focus:outline-none focus:border-concept-green"
                    >
                      <option value="approved_teachers">Approved teachers</option>
                      <option value="all_teachers">All teachers</option>
                      <option value="parents">Parents</option>
                    </select>
                    <p className="font-sans text-[11px] text-concept-ink/60 mt-1.5">
                      {annCount === null
                        ? 'Counting recipients…'
                        : `${annCount} recipient${annCount === 1 ? '' : 's'} will receive this announcement.`}
                    </p>
                  </div>

                  <div>
                    <label className="font-heading font-bold text-2xs uppercase tracking-wider text-concept-ink/60 block mb-2">
                      Subject
                    </label>
                    <input
                      type="text"
                      value={annSubject}
                      onChange={(e) => setAnnSubject(e.target.value)}
                      className="w-full bg-concept-mist/30 border border-concept-deep/10 rounded-xl py-2 px-3 max-sm:min-h-[44px] text-xs text-concept-ink focus:outline-none focus:border-concept-green"
                    />
                  </div>

                  <div>
                    <label className="font-heading font-bold text-2xs uppercase tracking-wider text-concept-ink/60 block mb-2">
                      Email Body
                    </label>
                    <textarea
                      rows="12"
                      value={annBody}
                      onChange={(e) => setAnnBody(e.target.value)}
                      className="w-full bg-concept-mist/30 border border-concept-deep/10 rounded-xl py-2 px-3 text-xs text-concept-ink focus:outline-none focus:border-concept-green font-sans resize-y"
                    />
                  </div>

                  <div>
                    <label className="font-heading font-bold text-2xs uppercase tracking-wider text-concept-ink/60 block mb-2">
                      In-App Notification Text
                    </label>
                    <textarea
                      rows="3"
                      value={annNotifText}
                      onChange={(e) => setAnnNotifText(e.target.value)}
                      className="w-full bg-concept-mist/30 border border-concept-deep/10 rounded-xl py-2 px-3 text-xs text-concept-ink focus:outline-none focus:border-concept-green font-sans resize-none"
                    />
                  </div>

                  {annResult && (
                    <div className="bg-concept-mist/40 border border-concept-deep/10 rounded-2xl p-4 font-sans text-[11px] text-concept-ink space-y-1">
                      {annResult.duplicate ? (
                        <p className="font-bold text-concept-deep">Already sent — an identical announcement went out within the last 10 minutes, so nothing was re-sent.</p>
                      ) : (
                        <p className="font-bold text-concept-deep">Announcement sent to {annResult.recipients} recipients.</p>
                      )}
                      <p>Emails sent: {annResult.emailsSent} · Emails failed: {annResult.emailsFailed} · In-app notifications: {annResult.notificationsCreated}</p>
                      {annResult.skippedNoProvider > 0 && (
                        <p>No mail provider is configured, so {annResult.skippedNoProvider} emails were not sent — the in-app notifications still went out.</p>
                      )}
                      {annResult.skippedNoEmail > 0 && (
                        <p>{annResult.skippedNoEmail} recipients have no email address on file (notification only).</p>
                      )}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={annSending || annCount === 0}
                    className="w-full py-3 bg-concept-green hover:bg-concept-deep/90 text-white font-sans text-2xs font-bold uppercase tracking-wider rounded-full transition-colors flex items-center justify-center gap-2 shadow-md shadow-concept-green/10"
                  >
                    {annSending ? "Sending announcement..." : `Send Announcement${annCount !== null ? ` (${annCount})` : ''}`}
                  </button>
                </form>
              </div>


            </div>
          </div>
        </div>
      )}

      {/* TOOLS: DATA MAINTENANCE — the reconcile tool, wallet reset,
          years backfill and clear-test-parents moved out of the old
          Emails tab (Phase 2): rare, deliberate, confirm-guarded
          operations get one demoted home, away from daily queues */}
      {activeSubSection === 'tools' && toolsTab === 'maintenance' && (
        <div className="space-y-8 animate-fade-up">
          <div>
            <span className="font-mono text-[9px] uppercase tracking-widest text-concept-green font-bold block">TOOLS — DATA MAINTENANCE</span>
            <h3 className="font-heading font-bold text-2xl text-concept-deep mt-1">Data Maintenance</h3>
            <p className="font-sans text-xs text-concept-ink/70 mt-1 max-w-xl">
              Rare, deliberate operations on live data. Each one is confirm-guarded and reports exactly what it did — nothing here runs on a schedule.
            </p>
          </div>
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-8 items-start">
              {/* Years of Experience Backfill */}
              <div className="bg-white border border-concept-deep/10 rounded-[2.5rem] p-6 md:p-8 shadow-sm space-y-4">
                <div>
                  <span className="font-mono text-2xs uppercase tracking-widest text-concept-green font-bold block">DATA MAINTENANCE</span>
                  <h3 className="font-heading font-bold text-lg text-concept-deep mt-0.5">Years of Experience Backfill</h3>
                  <p className="font-sans text-xs text-concept-ink/70 mt-1 leading-relaxed">
                    Copies the years of experience each teacher stated on their application into the canonical yearsExperience field the Grade A criterion reads. Records that already carry a canonical value are never changed, and records with no usable stated value are skipped — never guessed. Run a dry-run first: it writes nothing and shows exactly what would change.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={handleYearsBackfillDryRun}
                  disabled={yearsRunning || yearsApplying}
                  className="w-full py-3 bg-concept-green hover:bg-concept-deep/90 text-white font-sans text-2xs font-bold uppercase tracking-wider rounded-full transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  {yearsRunning ? "Running dry-run..." : "Run Dry-Run"}
                </button>

                {yearsPlan && (
                  <div className="bg-concept-mist/40 border border-concept-deep/10 rounded-2xl p-4 font-sans text-[11px] text-concept-ink space-y-2">
                    <p className="font-bold text-concept-deep">
                      Dry-run: {yearsPlan.scanned} teacher{yearsPlan.scanned === 1 ? '' : 's'} scanned · {yearsPlan.changes.length} to update · {yearsPlan.alreadyRecorded.length} already recorded · {yearsPlan.skipped.length} skipped. Nothing was written.
                    </p>
                    {yearsPlan.changes.length > 0 && (
                      <ul className="space-y-1">
                        {yearsPlan.changes.map((c) => (
                          <li key={c.id}>
                            <span className="font-bold text-concept-deep">{c.name || c.uid}</span>: yearsExperience = {c.to} <span className="text-concept-ink/60">(from {c.from.field}: {JSON.stringify(c.from.value)})</span>
                          </li>
                        ))}
                      </ul>
                    )}
                    {yearsPlan.skipped.length > 0 && (
                      <ul className="space-y-1 text-concept-ink/60">
                        {yearsPlan.skipped.map((s) => (
                          <li key={s.id}>
                            Skipped — <span className="font-bold">{s.name || s.uid}</span>: {s.reason}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}

                {yearsResult && (
                  <div className="bg-concept-mist/40 border border-concept-deep/10 rounded-2xl p-4 font-sans text-[11px] text-concept-ink space-y-1">
                    <p className="font-bold text-concept-deep">Backfill applied.</p>
                    <p>{yearsResult.updated} record{yearsResult.updated === 1 ? '' : 's'} updated · {yearsResult.alreadyRecorded} already recorded · {yearsResult.skipped} skipped (of {yearsResult.scanned} scanned). Run a fresh dry-run before applying again.</p>
                  </div>
                )}

                <button
                  type="button"
                  onClick={handleYearsBackfillApply}
                  disabled={yearsApplying || yearsRunning || !yearsPlan || yearsPlan.changes.length === 0}
                  className="w-full py-3 bg-concept-green hover:bg-concept-deep/90 text-white font-sans text-2xs font-bold uppercase tracking-wider rounded-full transition-colors flex items-center justify-center gap-2 shadow-md shadow-concept-green/10 disabled:opacity-50"
                >
                  {yearsApplying ? "Applying backfill..." : `Apply Backfill${yearsPlan && yearsPlan.changes.length > 0 ? ` (${yearsPlan.changes.length})` : ''}`}
                </button>
              </div>

              {/* Wallet Balance Reset */}
              <div className="bg-white border border-concept-deep/10 rounded-[2.5rem] p-6 md:p-8 shadow-sm space-y-4">
                <div>
                  <span className="font-mono text-2xs uppercase tracking-widest text-concept-green font-bold block">DATA MAINTENANCE</span>
                  <h3 className="font-heading font-bold text-lg text-concept-deep mt-0.5">Reset All Wallet Balances</h3>
                  <p className="font-sans text-xs text-concept-ink/70 mt-1 leading-relaxed">
                    Sets every parent's spendable wallet balance to ₦0. Escrow — money held against booked sessions — is never touched. Each zeroed account gets an audit ledger entry recording its previous balance, and wallets that belong to no user account are skipped and reported, never modified. This cannot be undone from the dashboard.
                  </p>
                </div>

                {!walletResetArmed ? (
                  <button
                    type="button"
                    onClick={() => { setWalletResetArmed(true); setWalletResetResult(null); }}
                    disabled={walletResetRunning}
                    className="w-full py-3 bg-concept-green hover:bg-concept-deep/90 text-white font-sans text-2xs font-bold uppercase tracking-wider rounded-full transition-colors flex items-center justify-center gap-2 shadow-md shadow-concept-green/10 disabled:opacity-50"
                  >
                    Reset All Wallet Balances…
                  </button>
                ) : (
                  <div className="bg-concept-mist/40 border border-concept-green/30 rounded-2xl p-4 space-y-3">
                    <p className="font-sans text-[11px] text-concept-ink leading-relaxed">
                      <span className="font-bold text-concept-green">Final confirmation.</span> Every parent wallet balance will be set to ₦0 immediately. Escrow balances stay exactly as they are.
                    </p>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={handleWalletResetExecute}
                        disabled={walletResetRunning}
                        className="flex-1 py-3 bg-concept-green hover:bg-concept-deep/90 text-white font-sans text-2xs font-bold uppercase tracking-wider rounded-full transition-colors disabled:opacity-50"
                      >
                        {walletResetRunning ? "Resetting..." : "Yes — Reset Every Balance to ₦0"}
                      </button>
                      <button
                        type="button"
                        onClick={() => setWalletResetArmed(false)}
                        disabled={walletResetRunning}
                        className="flex-1 py-3 bg-white border border-concept-deep/20 text-concept-deep font-sans text-2xs font-bold uppercase tracking-wider rounded-full transition-colors disabled:opacity-50"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}

                {walletResetResult && (
                  <div className="bg-concept-mist/40 border border-concept-deep/10 rounded-2xl p-4 font-sans text-[11px] text-concept-ink space-y-2">
                    <p className="font-bold text-concept-deep">
                      Reset complete: {walletResetResult.resetCount} account{walletResetResult.resetCount === 1 ? '' : 's'} zeroed · ₦{(walletResetResult.totalZeroedKobo / 100).toLocaleString()} total cleared.
                    </p>
                    {walletResetResult.accounts.length > 0 && (
                      <ul className="space-y-1">
                        {walletResetResult.accounts.map((a) => (
                          <li key={a.uid}>
                            <span className="font-bold text-concept-deep">{a.email || a.uid}</span>: was ₦{(a.previousBalanceKobo / 100).toLocaleString()} → ₦0
                          </li>
                        ))}
                      </ul>
                    )}
                    {walletResetResult.skippedOrphans.count > 0 && (
                      <p className="text-concept-ink/60">
                        Skipped {walletResetResult.skippedOrphans.count} orphan wallet{walletResetResult.skippedOrphans.count === 1 ? '' : 's'} (₦{(walletResetResult.skippedOrphans.totalKobo / 100).toLocaleString()}) — no matching user account, left untouched for reconciliation.
                      </p>
                    )}
                  </div>
                )}
              </div>

              {/* Payment Reconciliation */}
              <div className="bg-white border border-concept-deep/10 rounded-[2.5rem] p-6 md:p-8 shadow-sm space-y-4">
                <div>
                  <span className="font-mono text-2xs uppercase tracking-widest text-concept-green font-bold block">DATA MAINTENANCE</span>
                  <h3 className="font-heading font-bold text-lg text-concept-deep mt-0.5">Reconcile a Payment</h3>
                  <p className="font-sans text-xs text-concept-ink/70 mt-1 leading-relaxed">
                    For a Paystack payment that succeeded but never reached the parent's wallet — for example, a top-up whose webhook credit was parked in the wrong wallet before the identity fix. Paste the transaction reference: the server verifies the payment directly with Paystack and credits the parent's wallet through the same path the webhook uses. Safe to run twice — an already-credited payment is reported and nothing is written.
                  </p>
                </div>

                <div>
                  <label className="block text-[9px] text-concept-ink/50 uppercase font-bold mb-0.5">Paystack Transaction Reference</label>
                  <input
                    type="text"
                    placeholder="e.g. T829336365805594"
                    value={reconcileRef}
                    onChange={(e) => { setReconcileRef(e.target.value); setReconcileArmed(false); setReconcileResult(null); }}
                    className="w-full bg-white border border-concept-deep/10 rounded-xl p-2 max-sm:min-h-[44px] focus:outline-none focus:border-concept-green text-xs font-mono"
                  />
                </div>

                {!reconcileArmed ? (
                  <button
                    type="button"
                    onClick={() => { setReconcileArmed(true); setReconcileResult(null); }}
                    disabled={reconcileRunning || !reconcileRef.trim()}
                    className="w-full py-3 bg-concept-green hover:bg-concept-deep/90 text-white font-sans text-2xs font-bold uppercase tracking-wider rounded-full transition-colors flex items-center justify-center gap-2 shadow-md shadow-concept-green/10 disabled:opacity-50"
                  >
                    Reconcile Payment…
                  </button>
                ) : (
                  <div className="bg-concept-mist/40 border border-concept-green/30 rounded-2xl p-4 space-y-3">
                    <p className="font-sans text-[11px] text-concept-ink leading-relaxed">
                      <span className="font-bold text-concept-green">Final confirmation.</span> Payment <span className="font-mono font-bold">{reconcileRef.trim()}</span> will be verified with Paystack and, if it succeeded, credited to the paying parent's wallet. This moves real money.
                    </p>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={handlePaymentReconcile}
                        disabled={reconcileRunning}
                        className="flex-1 py-3 bg-concept-green hover:bg-concept-deep/90 text-white font-sans text-2xs font-bold uppercase tracking-wider rounded-full transition-colors disabled:opacity-50"
                      >
                        {reconcileRunning ? "Verifying..." : "Yes — Verify & Credit"}
                      </button>
                      <button
                        type="button"
                        onClick={() => setReconcileArmed(false)}
                        disabled={reconcileRunning}
                        className="flex-1 py-3 bg-white border border-concept-deep/20 text-concept-deep font-sans text-2xs font-bold uppercase tracking-wider rounded-full transition-colors disabled:opacity-50"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}

                {reconcileResult && (
                  <div className="bg-concept-mist/40 border border-concept-deep/10 rounded-2xl p-4 font-sans text-[11px] text-concept-ink space-y-1">
                    {reconcileResult.status === 'credited' && (
                      <>
                        <p className="font-bold text-concept-deep">Payment credited.</p>
                        <p>₦{((reconcileResult.amountKobo || 0) / 100).toLocaleString()} was credited to {reconcileResult.email || 'the parent'}'s wallet for reference <span className="font-mono">{reconcileResult.reference}</span>.{reconcileResult.reconciled ? ' The money was moved out of the stranded wallet it had been parked in.' : ''}</p>
                      </>
                    )}
                    {reconcileResult.status === 'already_credited' && (
                      <>
                        <p className="font-bold text-concept-deep">Already credited.</p>
                        <p>This payment is already in {reconcileResult.email || 'the parent'}'s wallet. Nothing was written.</p>
                      </>
                    )}
                    {reconcileResult.status === 'flagged' && (
                      <>
                        <p className="font-bold text-concept-green">Flagged for manual reconciliation.</p>
                        {reconcileResult.reason && (
                          <p>Reason: <span className="font-mono font-bold">{reconcileResult.reason}</span></p>
                        )}
                        <p>{reconcileResult.message}</p>
                      </>
                    )}
                    {reconcileResult.status === 'payer_lookup_unavailable' && (
                      <>
                        <p className="font-bold text-concept-green">Lookup unavailable — nothing was written.</p>
                        <p>{reconcileResult.message}</p>
                      </>
                    )}
                    {(reconcileResult.status === 'not_successful' || reconcileResult.status === 'not_found' || reconcileResult.status === 'dva_out_of_scope' || reconcileResult.status === 'booked') && (
                      <>
                        <p className="font-bold text-concept-deep">No credit made.</p>
                        <p>{reconcileResult.message}</p>
                      </>
                    )}
                  </div>
                )}
              </div>

              {/* Refund Calculator */}
              <div className="bg-white border border-concept-deep/10 rounded-[2.5rem] p-6 shadow-sm space-y-4">
                <span className="font-mono text-2xs uppercase tracking-widest text-concept-ink/50 block">REFUND ESTIMATOR</span>
                <h3 className="font-heading font-bold text-base text-concept-deep">Refund Amount Calculator</h3>
                <div className="space-y-3 font-sans text-xs">
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[8px] font-mono text-concept-ink/50 uppercase mb-1">Lesson Cost (NGN)</label>
                      <input 
                        type="number" 
                        value={refundCalcCost}
                        onChange={(e) => setRefundCalcCost(e.target.value)}
                        className="w-full bg-concept-mist/40 border border-concept-deep/10 rounded-xl px-3 py-2 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[8px] font-mono text-concept-ink/50 uppercase mb-1">Deduction Fee (%)</label>
                      <input 
                        type="number" 
                        value={refundCalcDeduct}
                        onChange={(e) => setRefundCalcDeduct(e.target.value)}
                        className="w-full bg-concept-mist/40 border border-concept-deep/10 rounded-xl px-3 py-2 focus:outline-none"
                      />
                    </div>
                  </div>
                  <div className="bg-concept-mist/50 border border-concept-deep/10 rounded-xl p-3 flex justify-between items-center">
                    <span className="font-bold text-[10px] text-concept-deep">Estimated Net Refund:</span>
                    <span className="font-heading font-bold text-sm text-concept-green">₦{refundCalcResult.toLocaleString()}</span>
                  </div>
                </div>
              </div>

            {/* Clear Test Parents — moved from the Parents registry
                header (Phase 2 demotion): a rare maintenance action,
                not a registry action */}
            <div className="bg-white border border-concept-deep/10 rounded-[2.5rem] p-6 md:p-8 shadow-sm space-y-4">
              <div>
                <span className="font-mono text-2xs uppercase tracking-widest text-concept-green font-bold block">DATA MAINTENANCE</span>
                <h3 className="font-heading font-bold text-lg text-concept-deep mt-0.5">Clear Test Parents</h3>
                <p className="font-sans text-xs text-concept-ink/70 mt-1 leading-relaxed">
                  Removes legacy mock/test parent accounts. The server only deletes test-pattern records and requires an explicit confirmation first — real parent accounts are never touched by this tool.
                </p>
              </div>
              <button
                type="button"
                onClick={handleClearParents}
                className="py-2.5 px-4 rounded-full border border-rose-300 text-rose-600 hover:bg-rose-50 font-mono text-[10px] font-bold uppercase tracking-wider transition-colors cursor-pointer"
              >
                Clear Test Parents
              </button>
            </div>
          </div>
        </div>
      )}

      {/* VIEW EMAIL PREVIEW MODAL */}
      {selectedViewEmail && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-concept-ink/60 backdrop-blur-2xs" onClick={() => setSelectedViewEmail(null)} />
          <div className="relative bg-white border border-concept-deep/20 rounded-[2rem] sm:rounded-[2.5rem] w-full max-w-2xl p-5 sm:p-8 shadow-2xl z-10 font-sans text-xs max-h-[90vh] overflow-y-auto">
            <div className="flex justify-between items-start mb-6 pb-2 border-b border-concept-deep/10">
              <div>
                <span className="font-mono text-[8px] uppercase tracking-wider text-concept-green block font-bold">
                  TRANSACTIONAL EMAIL SYSTEM PREVIEW
                </span>
                <h3 className="font-heading font-bold text-base text-concept-deep mt-0.5">
                  Audit Log Details
                </h3>
              </div>
              <button 
                onClick={() => setSelectedViewEmail(null)} 
                className="text-concept-green hover:underline font-mono text-[10px] font-bold"
              >
                Close Details
              </button>
            </div>

            {/* Email card mock */}
            <div className="border border-concept-deep/10 rounded-2xl p-6 bg-concept-mist/10 space-y-4">
              <div className="space-y-1 font-mono text-[10px] border-b border-concept-deep/5 pb-3">
                <div><span className="text-concept-ink/40">ID:</span> <span className="text-concept-deep font-bold">{selectedViewEmail.id}</span></div>
                <div><span className="text-concept-ink/40">FROM:</span> <span className="text-concept-deep">{selectedViewEmail.from || 'EduVista Africa <support@eduvistar.com>'}</span></div>
                <div><span className="text-concept-ink/40">TO:</span> <span className="text-concept-deep font-bold">{selectedViewEmail.to}</span></div>
                <div><span className="text-concept-ink/40">SUBJECT:</span> <span className="text-concept-green font-bold">{selectedViewEmail.subject}</span></div>
                <div><span className="text-concept-ink/40">DATE:</span> <span className="text-concept-ink">{new Date(selectedViewEmail.sentAt).toLocaleString()}</span></div>
                <div><span className="text-concept-ink/40">TEMPLATE:</span> <span className="text-concept-ink/60 uppercase">{selectedViewEmail.template}</span></div>
                {selectedViewEmail.messageId && (
                  <div><span className="text-concept-ink/40">SMTP ID:</span> <span className="text-concept-deep font-bold">{selectedViewEmail.messageId}</span></div>
                )}
              </div>

              {/* Email Content body */}
              <div className="bg-white border border-concept-deep/5 rounded-xl p-6 text-xs text-concept-ink leading-relaxed whitespace-pre-wrap font-sans max-h-[300px] overflow-y-auto">
                {selectedViewEmail.body}
              </div>
            </div>

            <div className="flex justify-end gap-3 mt-6">
              <button 
                onClick={() => setSelectedViewEmail(null)}
                className="py-2.5 px-6 bg-concept-green hover:bg-concept-deep/95 text-white font-mono text-[9px] uppercase tracking-wider font-bold rounded-full shadow-md"
              >
                Close Preview
              </button>
            </div>
          </div>
        </div>
      )}

      {/* PEOPLE: REGISTERED PARENTS REGISTRY (EXPORTABLE CSV) */}
      {activeSubSection === 'people' && peopleTab === 'mentorship' && (
        <AdminMentorship token={localStorage.getItem('eduvista_token')} />
      )}
      {activeSubSection === 'people' && peopleTab === 'parents' && (
        <div className="space-y-6 animate-fade-up">
          {/* Header strip */}
          <div className="bg-white border border-concept-deep/10 rounded-[2rem] p-6 sm:p-8 shadow-sm flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
            <div>
              <div className="flex items-center gap-2">
                <span className="font-mono text-[9px] uppercase tracking-widest text-concept-green font-bold">
                  REGISTRY & DATA MANAGEMENT
                </span>
                <span className="bg-emerald-50 border border-emerald-200 text-emerald-800 text-[9px] font-mono px-2 py-0.5 rounded-full font-bold">
                  NDPR & GDPR Compliant
                </span>
              </div>
              <h3 className="font-heading font-bold text-2xl text-concept-deep mt-1">Registered Parents</h3>
              <p className="font-sans text-xs text-concept-ink/70 mt-1 max-w-xl">
                Inspect parent accounts and export the registry to CSV. Teachers live in the Teachers list above — one list, one place.
              </p>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={downloadParentsCsv}
                className="py-2.5 px-4 rounded-full bg-concept-green hover:bg-concept-deep/90 text-white font-mono text-[10px] font-bold uppercase tracking-wider flex items-center gap-1.5 shadow-md shadow-concept-green/20 transition-all cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download Parents (CSV)</span>
              </button>
              <button
                type="button"
                onClick={fetchAdminData}
                className="p-2.5 rounded-full border border-concept-deep/15 hover:bg-concept-deep/5 text-concept-deep transition-colors cursor-pointer"
                title="Refresh user data"
              >
                <RefreshCw className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Search Bar */}
          <div className="bg-white border border-concept-deep/10 rounded-2xl p-4 shadow-sm flex flex-col sm:flex-row items-center justify-between gap-4">
            <span className="font-mono text-[10px] uppercase tracking-widest text-concept-ink/50 font-bold">
              {parentsList.length} registered parents
            </span>
            <div className="relative w-full sm:w-72">
              <Search className="w-4 h-4 text-concept-ink/40 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={userSearchQuery}
                onChange={(e) => setUserSearchQuery(e.target.value)}
                placeholder="Search parents by name, email, phone..."
                className="w-full bg-concept-mist/30 border border-concept-deep/15 rounded-xl pl-9 pr-3 py-2 max-sm:min-h-[44px] text-xs focus:outline-none focus:border-concept-green"
              />
            </div>
          </div>

          {/* PARENTS DIRECTORY VIEW */}
          {(
            <div className="space-y-4">
              {filteredParents.length === 0 ? (
                <div className="bg-white border border-concept-deep/10 rounded-[2rem] p-12 text-center space-y-3 font-sans">
                  <Users className="w-10 h-10 text-concept-deep/30 mx-auto" />
                  <h4 className="font-heading font-bold text-lg text-concept-deep">No Registered Parents Found</h4>
                  <p className="text-xs text-concept-ink/60 max-w-sm mx-auto">
                    New parents who create an account or request a tutor will automatically appear here with their verified credentials.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {filteredParents.map((parent) => (
                    <div
                      key={parent.uid}
                      className="bg-white border border-concept-deep/10 rounded-2xl p-5 shadow-xs hover:border-concept-green/30 hover:shadow-md transition-all flex flex-col justify-between"
                    >
                      <div className="space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <div className="w-10 h-10 rounded-full bg-concept-green/10 text-concept-deep flex items-center justify-center font-heading font-bold text-sm shrink-0">
                            {parent.name?.charAt(0) || 'P'}
                          </div>
                          <span className="font-mono text-[9px] bg-emerald-50 text-emerald-800 border border-emerald-200 px-2 py-0.5 rounded-full font-bold">
                            Client Account
                          </span>
                        </div>

                        <div>
                          <h4 className="font-heading font-bold text-base text-concept-deep truncate">{parent.name}</h4>
                          <span className="font-mono text-[11px] text-concept-ink/60 block truncate">{parent.email || 'No email provided'}</span>
                          {parent.phone && parent.phone !== 'Not provided' && (
                            <span className="font-mono text-[10px] text-concept-green block mt-0.5">{parent.phone}</span>
                          )}
                        </div>

                        <div className="pt-2 border-t border-concept-deep/5 space-y-1.5 font-sans text-xs">
                          <div className="flex justify-between items-center text-concept-ink/70">
                            <span className="text-[11px]">Enrolled Students:</span>
                            <span className="font-bold text-concept-deep">
                              {Array.isArray(parent.students) && parent.students.length > 0 ? parent.students.join(', ') : 'None registered yet'}
                            </span>
                          </div>
                          <div className="flex justify-between items-center text-concept-ink/70">
                            <span className="text-[11px]">Total Bookings:</span>
                            <span className="font-bold text-concept-deep">{parent.totalBookings || 0}</span>
                          </div>
                          <div className="flex justify-between items-center text-concept-ink/70">
                            <span className="text-[11px]">Wallet Balance:</span>
                            <span className="font-mono font-bold text-emerald-700">
                              ₦{(parent.walletBalance ? Math.round(parent.walletBalance / 100) : 0).toLocaleString()}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="pt-3 border-t border-concept-deep/5 mt-4 flex items-center justify-between text-[10px] font-mono text-concept-ink/50">
                        <span>Joined: {parent.createdAt ? new Date(parent.createdAt).toLocaleDateString() : 'Active'}</span>
                        <span className="text-emerald-700 font-bold">NDPR Protected</span>
                      </div>

                      {parent.uid !== currentUser?.uid && (
                        <div className="pt-3 mt-3 border-t border-concept-deep/5 flex justify-end">
                          <button
                            type="button"
                            disabled={deletingUserUid === parent.uid}
                            onClick={() => handleDeleteUser({ uid: parent.uid, name: parent.name, email: parent.email, role: 'Parent' })}
                            className="py-1.5 px-3 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50 font-mono text-[9px] uppercase font-bold tracking-wider transition-colors cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
                            title="Permanently delete this account"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>{deletingUserUid === parent.uid ? 'Deleting…' : 'Delete User'}</span>
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

        </div>
      )}

      {/* CONCIERGE TUTOR MATCHING CRM */}
      {activeSubSection === 'requests' && (
        <div className="space-y-6 animate-fade-up">
          {/* Header strip */}
          <div className="bg-white border border-concept-deep/10 rounded-[2rem] p-6 sm:p-8 shadow-sm flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
            <div>
              <div className="flex items-center gap-2">
                <span className="font-mono text-[9px] uppercase tracking-widest text-concept-green font-bold">
                  CONCIERGE INTAKE ENGINE
                </span>
                <span className="bg-concept-gold/10 text-concept-green text-[9px] font-mono px-2 py-0.5 rounded-full font-bold">
                  {tutorRequests.filter(r => r.status === 'Pending Match').length} Awaiting Match
                </span>
              </div>
              <h3 className="font-heading font-bold text-2xl text-concept-deep mt-1">Parent Tutor Matching CRM</h3>
              <p className="font-sans text-xs text-concept-ink/70 mt-1 max-w-xl">
                Match incoming parent requests with verified educators for home lessons and global virtual classes. Dispatch 1-click WhatsApp proposals.
              </p>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={fetchTutorRequests}
                className="py-2.5 px-4 max-sm:min-h-[44px] rounded-full border border-concept-deep/15 hover:bg-concept-deep/5 text-concept-deep font-mono text-[10px] font-bold uppercase tracking-wider flex items-center gap-1.5 transition-all cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingRequests ? 'animate-spin' : ''}`} />
                <span>Refresh Feed</span>
              </button>
            </div>
          </div>

          {/* Quick Status Filter Tabs (ScrollSliderRow — Emmanuel, 5 Dec 2026) */}
          <ScrollSliderRow rowClassName="flex items-center gap-2 overflow-x-auto pb-1 scrollbar-none">
            {[
              { id: 'all', label: `All Requests (${tutorRequests.length})` },
              { id: 'Pending Match', label: `Pending Match (${tutorRequests.filter(r => r.status === 'Pending Match').length})` },
              { id: 'Contacted', label: `Contacted (${tutorRequests.filter(r => r.status === 'Contacted').length})` },
              { id: 'Matched', label: `Matched (${tutorRequests.filter(r => r.status === 'Matched').length})` },
              { id: 'Closed', label: `Closed (${tutorRequests.filter(r => r.status === 'Closed').length})` },
              { id: 'Declined', label: `Declined (${tutorRequests.filter(r => r.status === 'Declined').length})` }
            ].map(tab => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setConciergeStatusFilter(tab.id)}
                className={`py-1.5 px-4 shrink-0 whitespace-nowrap max-sm:min-h-[44px] max-sm:inline-flex max-sm:items-center rounded-full font-heading font-bold text-[10px] uppercase tracking-wider transition-all duration-200 cursor-pointer ${
                  conciergeStatusFilter === tab.id
                    ? 'bg-concept-green text-white shadow-xs'
                    : 'bg-white hover:bg-concept-mist border border-concept-deep/10 text-concept-ink/70'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </ScrollSliderRow>

          {/* Requests Grid / Empty State */}
          {tutorRequests.length === 0 ? (
            <div className="bg-white border border-concept-deep/10 rounded-[2rem] p-12 text-center max-w-md mx-auto shadow-sm">
              <div className="w-14 h-14 rounded-full bg-concept-gold/10 text-concept-green flex items-center justify-center mx-auto mb-3">
                <Users className="w-7 h-7" />
              </div>
              <h4 className="font-heading font-bold text-base text-concept-deep mb-1">No Tutor Requests Yet</h4>
              <p className="font-sans text-xs text-concept-ink/60 leading-relaxed mb-4">
                Parent intake requests submitted via the "Request a Tutor" concierge wizard will appear here in real time.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {tutorRequests
                .filter(r => conciergeStatusFilter === 'all' || r.status === conciergeStatusFilter)
                .map((req) => {
                  const parentWhatsAppLink = (msg) => buildWhatsAppLink(req.phone, msg);
                  const isMatchingThis = selectedRequestForMatch?.id === req.id;

                  // Find matching educators
                  const reqSubjects = Array.isArray(req.subjects) ? req.subjects : [req.subjects || ''];
                  const matchedTeachers = applications.filter(t => {
                    const tSubjects = Array.isArray(t.subjects) ? t.subjects.map(s => s.toLowerCase()) : [];
                    return reqSubjects.some(sub => tSubjects.some(ts => ts.includes(sub.toLowerCase())));
                  }).slice(0, 4);

                  return (
                    <div 
                      key={req.id} 
                      className={`bg-white border rounded-[2rem] p-6 shadow-sm space-y-4 transition-all ${
                        req.status === 'Pending Match' 
                          ? 'border-concept-green/40 ring-1 ring-concept-green/10' 
                          : 'border-concept-deep/10'
                      }`}
                    >
                      {/* Top Row: Parent Name & Status */}
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-[9px] uppercase tracking-wider text-concept-ink/40 font-bold">
                              {req.id}
                            </span>
                            <span className="text-concept-ink/20">·</span>
                            <span className="font-mono text-[9px] text-concept-ink/50">
                              {new Date(req.createdAt).toLocaleDateString('en-NG', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                            </span>
                            {(() => {
                              const age = requestAge(req);
                              return age.label ? (
                                <>
                                  <span className="text-concept-ink/20">·</span>
                                  <span className="font-mono text-[9px] text-concept-ink/50 flex items-center gap-1">
                                    <Clock className="w-3 h-3" /> {age.label}
                                  </span>
                                  {age.overdue && (
                                    <span className="bg-rose-100 border border-rose-300 text-rose-800 font-mono text-[8px] font-bold px-1.5 py-0.5 rounded-full uppercase tracking-wider">
                                      Overdue &gt;4h
                                    </span>
                                  )}
                                </>
                              ) : null;
                            })()}
                          </div>
                          <h4 className="font-heading font-bold text-lg text-concept-deep mt-0.5">{req.parentName}</h4>
                          <span className="font-sans text-xs text-concept-ink/70 flex items-center gap-1.5 mt-0.5">
                            <Phone className="w-3.5 h-3.5 text-emerald-600" />
                            <b>{req.phone}</b>
                            {req.email && <span className="text-concept-ink/40">({req.email})</span>}
                          </span>
                        </div>

                        {/* Status Selector Dropdown — a Declined request
                            shows a static pill instead: 'Declined' is
                            terminal and is only ever set by the Decline
                            Request action (reason + notification), never
                            by this free status select. */}
                        {req.status === 'Declined' ? (
                          <span className="font-mono text-[10px] font-bold uppercase tracking-wider px-3 py-1.5 rounded-full border bg-rose-50 text-rose-800 border-rose-300">
                            Declined
                          </span>
                        ) : (
                        <select
                          value={req.status || 'Pending Match'}
                          onChange={(e) => handleUpdateRequestStatus(req.id, e.target.value)}
                          className={`font-mono text-[10px] font-bold uppercase tracking-wider px-3 py-1.5 rounded-full border cursor-pointer outline-none ${
                            req.status === 'Pending Match'
                              ? 'bg-amber-50 text-amber-800 border-amber-300'
                              : req.status === 'Matched'
                                ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                                : req.status === 'Contacted'
                                  ? 'bg-blue-50 text-blue-800 border-blue-300'
                                  : 'bg-gray-100 text-gray-700 border-gray-300'
                          }`}
                        >
                          <option value="Pending Match">Pending Match</option>
                          <option value="Contacted">Contacted</option>
                          <option value="Matched">Matched</option>
                          <option value="Closed">Closed</option>
                        </select>
                        )}
                      </div>

                      {/* Request Specs Matrix */}
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 bg-concept-mist/40 border border-concept-deep/10 rounded-2xl p-3.5 text-xs font-sans">
                        <div>
                          <span className="font-mono text-[8px] uppercase tracking-wider text-concept-ink/50 block font-bold">Grade / Stage</span>
                          <span className="font-bold text-concept-deep">{levelLabel(req.studentClass) || 'Primary / Secondary'}</span>
                        </div>
                        <div>
                          <span className="font-mono text-[8px] uppercase tracking-wider text-concept-ink/50 block font-bold">Delivery Mode</span>
                          <span className="font-bold text-concept-green flex items-center gap-1">
                            {req.lessonMode?.includes('Home') ? '🏡 Home Lessons' : '💻 Online Classes'}
                          </span>
                        </div>
                        <div>
                          <span className="font-mono text-[8px] uppercase tracking-wider text-concept-ink/50 block font-bold">Schedule</span>
                          <span className="font-bold text-concept-deep">{req.frequency || '3 days/week'}</span>
                        </div>
                        <div>
                          <span className="font-mono text-[8px] uppercase tracking-wider text-concept-ink/50 block font-bold">Curriculum</span>
                          <span className="font-bold text-concept-deep">{req.curriculum ? curriculumLabel(req.curriculum) : 'Not specified'}</span>
                        </div>
                        {req.yearGroupLabel && (
                          <div>
                            <span className="font-mono text-[8px] uppercase tracking-wider text-concept-ink/50 block font-bold">Class / Year Group</span>
                            <span className="font-bold text-concept-deep">{req.yearGroupLabel}</span>
                          </div>
                        )}
                        <div>
                          <span className="font-mono text-[8px] uppercase tracking-wider text-concept-ink/50 block font-bold">Requester Timezone</span>
                          <span className="font-bold text-concept-deep">{req.timezone || 'Africa/Lagos'}</span>
                        </div>
                        <div className="col-span-2 sm:col-span-3">
                          <span className="font-mono text-[8px] uppercase tracking-wider text-concept-ink/50 block font-bold">Location Hub / Neighborhood</span>
                          <span className="text-concept-ink/80 font-medium">
                            {req.locationCity} {req.locationArea ? `(${req.locationArea})` : ''}
                          </span>
                        </div>
                      </div>

                      {/* Subjects Pills */}
                      <div>
                        <span className="font-mono text-[9px] uppercase tracking-wider text-concept-ink/50 block font-bold mb-1.5">
                          Requested Subjects:
                        </span>
                        <div className="flex flex-wrap gap-1.5">
                          {(Array.isArray(req.subjects) ? req.subjects : [req.subjects]).map((sub, sIdx) => (
                            <span key={sIdx} className="bg-concept-green/10 text-concept-deep px-2.5 py-0.5 rounded-full text-xs font-bold">
                              {sub}
                            </span>
                          ))}
                        </div>
                      </div>

                      {/* Special Notes / Learning Goals */}
                      {req.notes && (
                        <div className="bg-white border border-concept-deep/10 rounded-xl p-3 text-xs font-sans text-concept-ink/80 italic">
                          "{req.notes}"
                        </div>
                      )}

                      {/* L4-2 Smart Matches — the ranked shortlist computed
                          server-side at submission and persisted on the
                          request. Assigning records the assignment and
                          notifies the teacher + parent. */}
                      {Array.isArray(req.matches) && req.matches.length > 0 && (
                        <div className="bg-emerald-50/60 border border-emerald-600/15 rounded-2xl p-4 space-y-2.5">
                          <div className="flex items-center justify-between">
                            <span className="font-heading font-bold text-[11px] text-concept-deep uppercase tracking-wider flex items-center gap-1.5">
                              <Sparkles className="w-3.5 h-3.5 text-emerald-700" />
                              Smart Matches ({req.matches.length})
                            </span>
                            <span className="font-mono text-[8px] text-concept-ink/45 uppercase tracking-wider">
                              Ranked at submission{req.matchedAt ? ` · ${new Date(req.matchedAt).toLocaleDateString('en-NG', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}` : ''}
                            </span>
                          </div>
                          <div className="space-y-2">
                            {req.matches.map((m, mIdx) => {
                              const isAssigned = req.assignedTeacherId === m.teacherId;
                              return (
                                <div key={m.teacherId} className={`bg-white border rounded-xl p-3 flex items-start gap-3 ${isAssigned ? 'border-emerald-500 ring-1 ring-emerald-500/40' : 'border-concept-deep/10'}`}>
                                  <span className="font-mono text-[10px] font-bold text-concept-ink/40 mt-0.5">#{mIdx + 1}</span>
                                  <div className="min-w-0 flex-1">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <span className="font-heading font-bold text-xs text-concept-deep">{m.name}</span>
                                      <span className={`font-mono text-[8px] font-bold px-1.5 py-0.5 rounded-full uppercase tracking-wide ${
                                        m.grade === 'Grade A'
                                          ? 'bg-amber-100 text-amber-800 border border-amber-300'
                                          : m.grade === 'Grade B'
                                            ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                                            : 'bg-gray-100 text-gray-600 border border-gray-300'
                                      }`}>
                                        {m.gradeLabel}
                                      </span>
                                      {m.provisional && (
                                        <span className="font-mono text-[8px] font-bold px-1.5 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200 uppercase tracking-wide">
                                          Application incomplete
                                        </span>
                                      )}
                                      <span className="font-mono text-[9px] text-concept-ink/45">
                                        Score {m.score}/100{m.rate ? ` · ₦${Number(m.rate).toLocaleString()}/hr` : ''}
                                      </span>
                                    </div>
                                    <span className="font-sans text-[10px] text-concept-ink/60 block mt-0.5 leading-relaxed">
                                      {(m.reasons || []).join(' · ')}
                                    </span>
                                  </div>
                                  {isAssigned ? (
                                    req.matchApprovalStatus === 'Awaiting Approval' ? (
                                      <span className="shrink-0 font-mono text-[9px] font-bold text-amber-700 uppercase tracking-wider flex items-center gap-1 mt-0.5">
                                        <Clock className="w-3.5 h-3.5" /> Proposed · Awaiting Approval
                                      </span>
                                    ) : (
                                      <span className="shrink-0 font-mono text-[9px] font-bold text-emerald-700 uppercase tracking-wider flex items-center gap-1 mt-0.5">
                                        <Check className="w-3.5 h-3.5" /> Assigned
                                      </span>
                                    )
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => handleAssignTutor(req.id, m.teacherId)}
                                      className="shrink-0 py-1.5 px-3 rounded-full bg-concept-green hover:bg-concept-deep/90 text-white font-heading font-bold text-[9px] uppercase tracking-wider transition-all cursor-pointer"
                                    >
                                      Assign
                                    </button>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                          {req.assignedTeacherId && (
                            <span className="font-mono text-[8px] text-concept-ink/45 block">
                              {req.matchApprovalStatus === 'Awaiting Approval' ? 'Match proposed' : 'Assignment recorded'}{req.assignedAt ? ` · ${new Date(req.assignedAt).toLocaleDateString('en-NG', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}` : ''}{req.matchApprovalStatus === 'Approved' && req.matchApprovedAt ? ` · Match approved ${new Date(req.matchApprovedAt).toLocaleDateString('en-NG', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}` : ''}
                            </span>
                          )}
                        </div>
                      )}

                      {/* Home-lessons match approval gate: a proposed
                          tutor for a home visit is NOT a match until an
                          admin approves it here. Approving finalises the
                          match and notifies tutor + parent; disapproving
                          (reason required, recorded) unassigns the tutor
                          and returns the request to tutor search. */}
                      {req.matchApprovalStatus === 'Awaiting Approval' && req.assignedTeacherId && (() => {
                        const proposed = applications.find(t => (t.id || t.uid) === req.assignedTeacherId)
                          || (Array.isArray(req.matches) ? req.matches.find(m => m.teacherId === req.assignedTeacherId) : null);
                        const proposedName = proposed?.name || 'Selected tutor';
                        const proposedProfileId = proposed?.username || proposed?.uid || proposed?.teacherId || req.assignedTeacherId;
                        const boxOpen = disapproveBoxFor === req.id;
                        return (
                          <div className="bg-amber-50/70 border border-amber-500/25 rounded-2xl p-4 space-y-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-heading font-bold text-[11px] text-amber-900 uppercase tracking-wider flex items-center gap-1.5">
                                <ShieldCheck className="w-3.5 h-3.5 text-amber-700" />
                                Home Lessons Match — Approval Required
                              </span>
                              <span className="font-mono text-[8px] text-concept-ink/45 uppercase tracking-wider">
                                Tutor &amp; parent not yet notified
                              </span>
                            </div>
                            <div className="flex flex-wrap items-center gap-2 text-xs font-sans">
                              <span className="text-concept-ink/70">Proposed tutor:</span>
                              <span className="font-heading font-bold text-concept-deep">{proposedName}</span>
                              <a
                                href={`https://eduvistar.com/teacher/${proposedProfileId}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 font-mono text-[9px] font-bold uppercase tracking-wider text-concept-green hover:underline"
                              >
                                View Profile <ExternalLink className="w-3 h-3" />
                              </a>
                            </div>
                            {!boxOpen ? (
                              <div className="flex flex-wrap gap-2">
                                <button
                                  type="button"
                                  onClick={() => handleMatchDecision(req.id, 'approve')}
                                  className="py-2 px-4 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white font-heading font-bold text-[10px] uppercase tracking-wider flex items-center gap-1.5 shadow-xs transition-all cursor-pointer"
                                >
                                  <UserCheck className="w-3.5 h-3.5" />
                                  <span>Approve Match</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => { setDisapproveBoxFor(req.id); setDisapproveReason(''); }}
                                  className="py-2 px-4 rounded-full border border-rose-300 bg-white hover:bg-rose-50 text-rose-700 font-heading font-bold text-[10px] uppercase tracking-wider flex items-center gap-1.5 transition-all cursor-pointer"
                                >
                                  <UserX className="w-3.5 h-3.5" />
                                  <span>Disapprove Match</span>
                                </button>
                              </div>
                            ) : (
                              <div className="space-y-2">
                                <input
                                  type="text"
                                  value={disapproveReason}
                                  onChange={(e) => setDisapproveReason(e.target.value)}
                                  placeholder="Reason for disapproving this match (required — recorded with the decision)"
                                  className="w-full bg-white border border-rose-300/60 rounded-xl px-3.5 py-2.5 text-xs font-sans text-concept-ink outline-none focus:border-rose-400"
                                />
                                <div className="flex flex-wrap gap-2">
                                  <button
                                    type="button"
                                    disabled={!disapproveReason.trim()}
                                    onClick={() => handleMatchDecision(req.id, 'disapprove')}
                                    className="py-2 px-4 rounded-full bg-rose-600 hover:bg-rose-700 disabled:opacity-40 disabled:cursor-not-allowed text-white font-heading font-bold text-[10px] uppercase tracking-wider flex items-center gap-1.5 shadow-xs transition-all cursor-pointer"
                                  >
                                    <UserX className="w-3.5 h-3.5" />
                                    <span>Confirm Disapproval</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => { setDisapproveBoxFor(null); setDisapproveReason(''); }}
                                    className="py-2 px-3 rounded-full border border-concept-deep/20 hover:bg-concept-deep/5 text-concept-deep font-mono text-[9px] uppercase tracking-wider font-bold cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        );
                      })()}

                      {/* The latest disapproval, so a fresh tutor search
                          starts informed (full history: matchApprovalLog). */}
                      {req.matchApprovalStatus !== 'Awaiting Approval' && Array.isArray(req.matchApprovalLog) && (() => {
                        const lastDisapproval = [...req.matchApprovalLog].reverse().find(e => e.action === 'disapproved');
                        if (!lastDisapproval) return null;
                        return (
                          <div className="bg-rose-50/60 border border-rose-300/30 rounded-xl px-3.5 py-2.5 text-[11px] font-sans text-rose-900">
                            Previous match disapproved{lastDisapproval.teacherName ? ` (${lastDisapproval.teacherName})` : ''}
                            {lastDisapproval.at ? ` · ${new Date(lastDisapproval.at).toLocaleDateString('en-NG', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}` : ''}
                            {lastDisapproval.reason ? `: "${lastDisapproval.reason}"` : ''}
                          </div>
                        );
                      })()}

                      {/* The decline record, when this request was
                          declined: who decided, when, and the internal
                          reason (full history: requestDecisionLog).
                          The requester received the courteous platform
                          message, not this note. */}
                      {req.status === 'Declined' && Array.isArray(req.requestDecisionLog) && (() => {
                        const declineEntry = [...req.requestDecisionLog].reverse().find(e => e.action === 'declined');
                        if (!declineEntry) return null;
                        return (
                          <div className="bg-rose-50/60 border border-rose-300/30 rounded-xl px-3.5 py-2.5 text-[11px] font-sans text-rose-900">
                            Request declined{declineEntry.at ? ` · ${new Date(declineEntry.at).toLocaleDateString('en-NG', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}` : ''}
                            {declineEntry.reason ? `: "${declineEntry.reason}"` : ''}
                            {' '}— the requester has been notified.
                          </div>
                        );
                      })()}

                      {/* Actions Strip */}
                      <div className="pt-2 border-t border-concept-deep/10 flex flex-wrap items-center justify-between gap-3">
                        <button
                          type="button"
                          onClick={() => {
                            if (isMatchingThis) {
                              setSelectedRequestForMatch(null);
                              setSelectedTutorsForProposal([]);
                            } else {
                              setSelectedRequestForMatch(req);
                              // Prefer the persisted smart-match shortlist
                              // for the proposal; fall back to the manual
                              // subject filter when there is none.
                              const smartIds = (Array.isArray(req.matchedTeacherIds) ? req.matchedTeacherIds : [])
                                .filter(id => applications.some(t => (t.id || t.uid) === id));
                              setSelectedTutorsForProposal(smartIds.length > 0 ? smartIds : matchedTeachers.map(t => t.id || t.uid));
                            }
                          }}
                          className="py-2 px-4 rounded-full bg-concept-green text-white font-heading font-bold text-[10px] uppercase tracking-wider flex items-center gap-1.5 hover:bg-concept-deep/90 transition-all shadow-xs cursor-pointer"
                        >
                          <Sparkles className="w-3.5 h-3.5" />
                          <span>{isMatchingThis ? 'Hide Match Panel' : 'Manual Tutor Search'}</span>
                        </button>

                        {/* Decline Request: closes the request itself
                            while it still awaits a match. The reason
                            box below the strip collects the required
                            reason before anything is sent. */}
                        {(req.status === 'Pending Match' || req.status === 'Contacted') && declineBoxFor !== req.id && (
                          <button
                            type="button"
                            onClick={() => { setDeclineBoxFor(req.id); setDeclineReason(''); }}
                            className="py-2 px-4 rounded-full border border-rose-300 bg-white hover:bg-rose-50 text-rose-700 font-heading font-bold text-[10px] uppercase tracking-wider flex items-center gap-1.5 transition-all cursor-pointer"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            <span>Decline Request</span>
                          </button>
                        )}

                        {parentWhatsAppLink() && (
                        <a
                          href={parentWhatsAppLink(
                            `Hello ${req.parentName}! This is EduVista Africa Academic Advisors. We received your tutor request for ${Array.isArray(req.subjects) ? req.subjects.join(', ') : req.subjects} (${req.studentClass}). We are preparing your verified educator match proposals now!`
                          )}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="py-2 px-3.5 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white font-heading font-bold text-[10px] uppercase tracking-wider flex items-center gap-1 shadow-xs transition-all cursor-pointer"
                        >
                          <MessageSquare className="w-3.5 h-3.5 fill-current" />
                          <span>WhatsApp Parent</span>
                        </a>
                        )}
                      </div>

                      {/* Decline-reason box (mirrors the disapprove
                          box): the reason is required and recorded on
                          the request; the requester is notified with
                          the courteous platform message. */}
                      {declineBoxFor === req.id && (req.status === 'Pending Match' || req.status === 'Contacted') && (
                        <div className="bg-rose-50/60 border border-rose-300/40 rounded-2xl p-4 space-y-2">
                          <span className="font-heading font-bold text-[11px] text-rose-900 uppercase tracking-wider block">
                            Decline this request — the parent will be notified
                          </span>
                          <input
                            type="text"
                            value={declineReason}
                            onChange={(e) => setDeclineReason(e.target.value)}
                            placeholder="Reason for declining this request (required — recorded with the decision, not sent to the parent)"
                            className="w-full bg-white border border-rose-300/60 rounded-xl px-3.5 py-2.5 text-xs font-sans text-concept-ink outline-none focus:border-rose-400"
                          />
                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              disabled={!declineReason.trim()}
                              onClick={() => handleDeclineRequest(req.id)}
                              className="py-2 px-4 rounded-full bg-rose-600 hover:bg-rose-700 disabled:opacity-40 disabled:cursor-not-allowed text-white font-heading font-bold text-[10px] uppercase tracking-wider flex items-center gap-1.5 shadow-xs transition-all cursor-pointer"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                              <span>Confirm Decline</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => { setDeclineBoxFor(null); setDeclineReason(''); }}
                              className="py-2 px-3 rounded-full border border-concept-deep/20 hover:bg-concept-deep/5 text-concept-deep font-mono text-[9px] uppercase tracking-wider font-bold cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      )}

                      {/* Matching Drawer */}
                      {isMatchingThis && (
                        <div className="bg-concept-mist/50 border border-concept-green/20 rounded-2xl p-4 space-y-3 animate-fade-in mt-3">
                          <div className="flex justify-between items-center">
                            <span className="font-heading font-bold text-xs text-concept-deep uppercase tracking-wider">
                              Manual Subject Matches ({matchedTeachers.length})
                            </span>
                            <span className="font-mono text-[9px] text-concept-ink/50">
                              Select tutors to include in proposal
                            </span>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            {matchedTeachers.map((t) => {
                              const isPicked = selectedTutorsForProposal.includes(t.id || t.uid);
                              return (
                                <div
                                  key={t.id || t.uid}
                                  onClick={() => {
                                    if (isPicked) {
                                      setSelectedTutorsForProposal(prev => prev.filter(id => id !== (t.id || t.uid)));
                                    } else {
                                      setSelectedTutorsForProposal(prev => [...prev, (t.id || t.uid)]);
                                    }
                                  }}
                                  className={`p-3 rounded-xl border flex items-center gap-3 cursor-pointer transition-all ${
                                    isPicked 
                                      ? 'bg-white border-concept-green ring-1 ring-concept-green shadow-xs' 
                                      : 'bg-white/60 border-concept-deep/10 hover:border-concept-deep/30'
                                  }`}
                                >
                                  <img
                                    src={getTeacherAvatar(t.avatar, t.name)}
                                    alt={t.name}
                                    className="w-10 h-10 min-w-[2.5rem] rounded-full object-cover object-top border border-concept-deep/10 shrink-0"
                                    onError={handleAvatarError(t.name)}
                                  />
                                  <div className="min-w-0 flex-1 text-left">
                                    <h5 className="font-heading font-bold text-xs text-concept-deep truncate">{t.name}</h5>
                                    <span className="text-[10px] text-concept-green font-bold block">
                                      ₦{(Number(t.rate) / 100).toLocaleString()}/hr · {(t.reviewsCount > 0 && t.rating != null) ? `${Number(t.rating).toFixed(1)}★ (${t.reviewsCount} review${t.reviewsCount === 1 ? '' : 's'})` : 'No reviews yet'}
                                    </span>
                                    <span className="text-[9px] text-concept-ink/50 truncate block">
                                      {Array.isArray(t.subjects) ? t.subjects.slice(0, 2).join(', ') : t.subjects}
                                    </span>
                                  </div>
                                  <div className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                                    isPicked ? 'bg-concept-green border-concept-green text-white' : 'border-concept-deep/30'
                                  }`}>
                                    {isPicked && <Check className="w-2.5 h-2.5" />}
                                  </div>
                                </div>
                              );
                            })}
                          </div>

                          {/* 1-Click WhatsApp Proposal Dispatch */}
                          {selectedTutorsForProposal.length > 0 && (() => {
                            const pickedTutorObjects = applications.filter(t => selectedTutorsForProposal.includes(t.id || t.uid));
                            const proposalMsg = `Hello ${req.parentName}! This is EduVista Africa Academic Advisors following up on your request for private tutoring in ${Array.isArray(req.subjects) ? req.subjects.join(', ') : req.subjects} (${req.lessonMode} - ${req.studentClass}).\n\nWe have audited and matched these verified educators for your child:\n\n${pickedTutorObjects.map((t, i) => `${i + 1}. *${t.name}* (${(t.reviewsCount > 0 && t.rating != null) ? `${Number(t.rating).toFixed(1)}★ from ${t.reviewsCount} parent review${t.reviewsCount === 1 ? '' : 's'} · ` : ''}verified educator)\n   Specializes in: ${Array.isArray(t.subjects) ? t.subjects.slice(0, 3).join(', ') : t.subjects}\n   Rate: ₦${(Number(t.rate) / 100).toLocaleString()}/hr (payment held in escrow)\n   Profile: https://eduvistar.com/teacher/${t.username || t.uid}\n`).join('\n')}\nWould you like us to schedule your child's 1st lesson test-drive?`;

                            return (
                              <div className="pt-2 flex flex-wrap items-center justify-between gap-2 border-t border-concept-deep/10">
                                {parentWhatsAppLink(proposalMsg) && (
                                <a
                                  href={parentWhatsAppLink(proposalMsg)}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  onClick={() => handleUpdateRequestStatus(req.id, 'Matched', selectedTutorsForProposal)}
                                  className="py-2.5 px-4 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white font-heading font-bold text-xs uppercase tracking-wider flex items-center gap-1.5 shadow-md transition-all cursor-pointer"
                                >
                                  <MessageSquare className="w-4 h-4 fill-current" />
                                  <span>Send Pre-Filled WhatsApp Proposal ({selectedTutorsForProposal.length} Tutors)</span>
                                </a>
                                )}

                                <button
                                  type="button"
                                  onClick={() => handleUpdateRequestStatus(req.id, 'Matched', selectedTutorsForProposal)}
                                  className="py-2 px-3 rounded-full border border-concept-deep/20 hover:bg-concept-deep/5 text-concept-deep font-mono text-[9px] uppercase tracking-wider font-bold cursor-pointer"
                                >
                                  Mark as Matched
                                </button>
                              </div>
                            );
                          })()}
                        </div>
                      )}

                    </div>
                  );
                })}
            </div>
          )}
        </div>
      )}

      {/* ACADEMY CERTIFICATE MODAL — renders ONLY the data returned by the
          admin-only certificate endpoint (real name, real completion date,
          record-derived reference). "Download Certificate PDF" opens the
          browser print dialog over a print-isolated rendering of the
          certificate (see the @media print rules below), so the saved PDF
          contains the certificate alone. */}
      {certData && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-concept-ink/50 backdrop-blur-xs" onClick={() => setCertData(null)} />
          <div className="bg-concept-mist border border-concept-deep/10 rounded-[2rem] p-6 w-full max-w-3xl relative z-10 shadow-2xl max-h-[92vh] overflow-y-auto">
            <div
              id="academy-certificate-print"
              className="bg-[#FAF8F5] text-concept-ink border-8 border-concept-green rounded-[2rem] p-8 md:p-12 relative"
              style={{ borderStyle: 'double' }}
            >
              <div className="absolute top-5 left-5 right-5 bottom-5 border border-concept-deep/10 pointer-events-none" />
              <div className="text-center space-y-5 relative z-10">
                <span className="font-mono text-[10px] tracking-widest text-concept-green font-bold block uppercase">
                  EduVista Africa
                </span>
                <h3 className="font-heading font-extrabold text-2xl md:text-3xl text-concept-deep tracking-tight uppercase leading-snug">
                  {certData.programme}
                </h3>
                <p className="font-sans text-xs italic text-concept-ink/60">
                  This certificate of completion is proudly awarded to
                </p>
                <div className="py-2 border-b-2 border-concept-green/40 max-w-md mx-auto">
                  <h4 className="font-heading font-bold text-2xl md:text-3xl text-concept-deep tracking-tight">
                    {certData.teacherName}
                  </h4>
                </div>
                <p className="font-sans text-[11px] text-concept-ink/80 leading-relaxed max-w-lg mx-auto">
                  For successfully completing all {certData.totalModules} modules of the {certData.programme}:
                </p>
                <ul className="font-sans text-[11px] text-concept-ink/80 space-y-1 max-w-md mx-auto text-left inline-block">
                  {certData.modules.map((m) => (
                    <li key={m.id}>Module {m.id}: {m.title}</li>
                  ))}
                </ul>
                <div className="pt-6 border-t border-concept-deep/10 flex flex-col sm:flex-row justify-between gap-3 font-mono text-[9px] text-concept-ink/60 text-left">
                  <div>
                    DATE COMPLETED:{' '}
                    <span className="font-bold text-concept-ink">
                      {certData.completedAt
                        ? new Date(certData.completedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
                        : 'Not recorded'}
                    </span>
                  </div>
                  <div>
                    CERTIFICATE REFERENCE: <span className="font-bold text-concept-ink">{certData.reference}</span>
                  </div>
                  <div>
                    ISSUED BY: <span className="font-bold text-concept-ink">EduVista Administration</span>
                  </div>
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-3 mt-6">
              <button
                onClick={() => setCertData(null)}
                className="py-2.5 px-6 bg-white border border-concept-deep/20 text-concept-deep hover:bg-concept-deep/5 font-mono text-[9px] uppercase tracking-wider font-bold rounded-full"
              >
                Close
              </button>
              <button
                onClick={() => window.print()}
                className="py-2.5 px-6 bg-concept-green hover:bg-concept-deep/95 text-white font-mono text-[9px] uppercase tracking-wider font-bold rounded-full shadow-md inline-flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" /> Download Certificate PDF
              </button>
            </div>
          </div>
          <style>{`
            @media print {
              body * { visibility: hidden; }
              #academy-certificate-print, #academy-certificate-print * { visibility: visible; }
              #academy-certificate-print { position: fixed; inset: 0; }
            }
          `}</style>
        </div>
      )}

    </section>
  );
}
