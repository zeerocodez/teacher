import { useEffect, useState } from 'react';
import { trackById, MENTOR_TRACKS, MENTOR_STATUSES, MENTOR_MIN_AGE, MENTOR_INTERVIEW_QUESTIONS, MENTOR_AVAILABILITY_DAYS, MENTOR_AVAILABILITY_SLOTS, availabilityCalendarSummary, lagosToday } from '../utils/mentorship';
import { uploadMentorMedia, MENTOR_VIDEO_MAX_BYTES } from '../utils/mentorMediaUpload';
import { probeVideoDuration, checkVideoDuration } from '../utils/mediaStandards';

// Admin vetting for Mentors Connect: every submitted field visible,
// grouped as collected. Approval is gated server-side on the four
// vetting checks; consent verification unlocks under-18 booking.
export default function AdminMentorship({ token }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState('mentors');
  const [editingMentor, setEditingMentor] = useState(null); // null | 'new' | mentor record
  const [notice, setNotice] = useState('');

  const load = async () => {
    try {
      const r = await fetch('/api/mentorship/admin/overview', { headers: { Authorization: `Bearer ${token}` } });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Failed to load');
      setData(d);
    } catch (e) { setError(e.message); }
  };
  useEffect(() => { load(); }, []);

  const patch = async (kind, id, body) => {
    setError('');
    const r = await fetch(`/api/mentorship/admin/${kind}/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });
    const d = await r.json();
    if (!r.ok) { setError(d.error || 'Update failed'); return null; }
    load();
    return d;
  };

  // Private documents open through a short-lived, file-bound access
  // link minted by the server. The session token never goes in a URL.
  const openPrivateFile = async (url) => {
    const fileName = String(url || '').split('/uploads/').pop();
    const r = await fetch('/api/uploads/access', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ fileName }),
    });
    const d = await r.json().catch(() => ({}));
    if (r.ok && d.url) window.open(d.url, '_blank', 'noreferrer');
    else setError(d.error || 'Could not open that document.');
  };

  const copyInviteLink = async (r) => {
    const d = await patch('recommendations', r.id, { status: 'invited' });
    if (!d?.invitePath) { setError('Invite could not be created. Please try again.'); return; }
    const link = `${window.location.origin}${d.invitePath}`;
    try { await navigator.clipboard?.writeText(link); } catch { /* notice below still shows the path */ }
    setNotice(`Personal invite link copied for ${r.nomineeName} and marked invited. Send it only to ${r.nomineeEmail}; it expires in 14 days, works once, and full vetting still applies.`);
  };

  const removeMentor = async (m) => {
    if (!window.confirm(`Remove mentor ${m.firstName} ${m.lastName}? Their profile will disappear from Mentors Connect. Booking history is kept.`)) return;
    setError('');
    const r = await fetch(`/api/mentorship/admin/mentors/${m.id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { setError(d.error || 'Remove failed'); return; }
    setNotice(`Removed ${m.firstName} ${m.lastName}.`);
    load();
  };

  if (error && !data) return <p className="text-sm text-rose-600">{error}</p>;
  if (!data) return <p className="text-sm text-concept-ink/60">Loading mentorship queues…</p>;
  const trackName = (id) => trackById(id)?.name || id;
  const btn = 'min-h-[44px] px-4 rounded-full text-xs font-bold cursor-pointer';

  return (
    <div className="space-y-5">
      <div>
        <h3 className="font-heading font-extrabold text-xl text-concept-deep">Mentors Connect</h3>
        <p className="text-xs text-concept-ink/60 mt-1">
          {data.mentors.filter(m => m.status === 'pending').length} mentor applications waiting ·{' '}
          {data.mentees.filter(m => m.status === 'consent_pending').length} guardian consents to verify ·{' '}
          {data.bookings.filter(b => b.status === 'pending_confirmation').length} bookings to confirm · {(data.recommendations || []).filter(r => r.status === 'new').length} mentor recommendations to review
        </p>
      </div>
      {notice && <p className="bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-2xl px-4 py-3 text-sm">{notice}</p>}
      {error && <p className="bg-rose-50 border border-rose-200 text-rose-700 rounded-2xl px-4 py-3 text-sm">{error}</p>}
      <div className="flex flex-wrap gap-2">
        {[['mentors', `Mentors (${data.mentors.length})`], ['recommendations', `Recommendations (${(data.recommendations || []).length})`], ['mentees', `Mentees (${data.mentees.length})`], ['bookings', `Bookings (${data.bookings.length})`]].map(([id, label]) => (
          <button key={id} type="button" onClick={() => setTab(id)}
            className={`${btn} ${tab === id ? 'bg-concept-green text-white' : 'bg-white border border-concept-deep/15 text-concept-deep'}`}>{label}</button>
        ))}
      </div>

      {tab === 'mentors' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-concept-ink/70">Add, edit or remove mentor profiles. Approved mentors appear on the public page; approval requires all four vetting checks.</p>
            <button type="button" onClick={() => setEditingMentor('new')} className={`${btn} bg-[#DC6733] text-white shrink-0`}>+ Add mentor</button>
          </div>
          {editingMentor && (
            <MentorEditor
              key={editingMentor === 'new' ? 'new' : editingMentor.id}
              token={token}
              mentor={editingMentor === 'new' ? null : editingMentor}
              onCancel={() => setEditingMentor(null)}
              onSaved={(msg) => { setEditingMentor(null); setNotice(msg); load(); }}
            />
          )}
          {data.mentors.length === 0 && <p className="text-sm text-concept-ink/60">No mentor applications yet. Mentors join by recommendation and invitation only. Next step: review recommendations and copy an invite link.</p>}
          {data.mentors.map(m => (
            <article key={m.id} className="bg-white rounded-3xl border border-concept-deep/10 p-5">
              <div className="flex flex-wrap justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  {m.photoUrl
                    ? <img src={m.photoUrl} alt={`${m.firstName} ${m.lastName}`} className="w-14 h-14 rounded-2xl object-cover object-top shrink-0" />
                    : <span className="w-14 h-14 rounded-2xl bg-concept-mist flex items-center justify-center font-heading font-extrabold text-concept-deep shrink-0">{(m.firstName || '?')[0]}{(m.lastName || '')[0] || ''}</span>}
                  <h4 className="font-heading font-bold text-concept-deep">{m.firstName} {m.lastName}: {m.headline}</h4>
                </div>
                <span className="font-mono text-[10px] uppercase tracking-wider px-2.5 py-1 rounded-full bg-concept-mist">{m.status}</span>
              </div>
              <dl className="grid sm:grid-cols-2 gap-x-6 gap-y-1.5 text-sm text-concept-ink/80 mt-3">
                <div>Email: {m.email}</div><div>Phone: {m.phone}</div>
                <div>Profession: {m.profession} · {m.organisation || 'Not submitted'}</div>
                <div>Experience: {m.yearsExperience} yrs · {m.city}, {m.country}</div>
                <div>Tracks: {(m.trackIds || []).map(trackName).join(', ')}</div>
                <div>Availability: {m.availability || 'Not submitted'} · Max mentees: {m.maxMentees}</div>
                <div>Expertise: {m.expertise || 'Not submitted'}</div>
                <div>Qualifications: {m.qualifications || 'Not submitted'}</div>
                <div>LinkedIn: {m.linkedin || 'Not submitted'}</div>
                <div>Languages: {m.languages || 'Not submitted'}</div>
                <div>Referee: {m.referenceName}: {m.referenceContact}</div>
                <div>Applied: {new Date(m.createdAt).toLocaleString()}</div>
                <div>Source: {m.source === 'recommendation' ? 'Recommended mentor (full vetting still required)' : 'Direct application'}</div>
                <div>Age: {m.age || 'Not submitted'}</div>
                <div>Payout: {m.bankName || 'Not submitted'} · {m.accountNumber || 'Not submitted'}</div>
                <div>Portfolio: {m.portfolioUrl || 'Not submitted'}{m.portfolioWorks ? `: ${m.portfolioWorks}` : ''}</div>
                <div>Social: {Object.entries(m.socialLinks || {}).map(([k, v]) => `${k}: ${v}`).join(' · ') || m.linkedin || 'Not submitted'}</div>
                <div>Weekly availability: {availabilityCalendarSummary(m.availabilityCalendar) || m.availability || 'Not submitted'}{m.timezone ? ` (${m.timezone})` : ''}</div>
                <div>C.V.: {m.cvUrl ? (m.cvUrl.startsWith('/uploads/')
                    ? <button type="button" className="font-bold text-[#DC6733] break-all underline" onClick={() => openPrivateFile(m.cvUrl)}>{m.cvFileName || 'View C.V.'}</button>
                    : <a className="font-bold text-[#DC6733] break-all" href={m.cvUrl} target="_blank" rel="noreferrer">{m.cvFileName || 'View C.V.'}</a>) : 'Not submitted'}</div>
                <div>Identity: {m.identityDocumentType || 'Not submitted'} {m.identityDocumentRef || ''}</div>
                <div>References: {(m.references || []).map(r => `${r.name} (${r.relationship}): ${r.contact}`).join(' · ') || `${m.referenceName || ''}: ${m.referenceContact || ''}`}</div>
                <div>Intro video: {m.introVideoUrl ? <a className="font-bold text-[#DC6733] break-all" href={m.introVideoUrl} target="_blank" rel="noreferrer">{m.introVideoUrl}</a> : 'Not submitted'}{m.introVideoDurationSeconds ? ` (${Math.round(m.introVideoDurationSeconds)}s)` : ''}</div>
              </dl>
              <p className="text-sm text-concept-ink/75 mt-3 leading-relaxed">{m.bio}</p>
              {m.interviewAnswers && (
                <div className="mt-3 space-y-2">
                  {MENTOR_INTERVIEW_QUESTIONS.map(({ key, question }) => (
                    <p key={key} className="text-sm text-concept-ink/75 leading-relaxed"><b className="text-concept-deep">{question}</b><br />{m.interviewAnswers[key] || 'Not submitted'}</p>
                  ))}
                </div>
              )}
              <MentorDeclarationAdmin mentor={m} patch={patch} btn={btn} />
              <div className="flex flex-wrap gap-2 mt-4">
                {[['idChecked', 'ID checked'], ['referenceChecked', 'Referee checked'], ['interviewDone', 'Interview done'], ['safeguardingSigned', 'Safeguarding signed']].map(([k, label]) => (
                  <button key={k} type="button" onClick={() => patch('mentors', m.id, { vetting: { [k]: !(m.vetting || {})[k] } })}
                    className={`${btn} ${(m.vetting || {})[k] ? 'bg-concept-green text-white' : 'bg-white border border-concept-deep/20 text-concept-deep'}`}>
                    {(m.vetting || {})[k] ? '✓ ' : ''}{label}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap gap-2 mt-3">
                <button type="button" onClick={() => patch('mentors', m.id, { status: 'approved' })} className={`${btn} bg-concept-deep text-white`}>Approve mentor</button>
                <button type="button" onClick={() => patch('mentors', m.id, { featured: !m.featured })} className={`${btn} bg-white border border-concept-deep/20 text-concept-deep`}>{m.featured ? 'Unfeature' : 'Feature'}</button>
                <button type="button" onClick={() => patch('mentors', m.id, { status: 'suspended' })} className={`${btn} bg-rose-50 text-rose-700 border border-rose-200`}>Suspend</button>
                <button type="button" onClick={() => patch('mentors', m.id, { status: 'rejected' })} className={`${btn} bg-white border border-rose-200 text-rose-700`}>Reject</button>
                <button type="button" onClick={() => setEditingMentor(m)} className={`${btn} bg-[#DC6733] text-white`}>Edit info / photo</button>
                <button type="button" onClick={() => removeMentor(m)} className={`${btn} bg-rose-600 text-white`}>Remove mentor</button>
              </div>
            </article>
          ))}
        </div>
      )}


      {tab === 'recommendations' && (
        <div className="space-y-4">
          <p className="text-sm text-concept-ink/70">Mentor recommendations are introductions only. Invite the nominee to complete the full mentor application; ID, reference, interview and safeguarding vetting still apply before approval.</p>
          {(data.recommendations || []).length === 0 && <p className="text-sm text-concept-ink/60">No mentor recommendations yet. Next step: share /mentors/recommend.</p>}
          {(data.recommendations || []).map(r => {
            return (
              <article key={r.id} className="bg-white rounded-3xl border border-concept-deep/10 p-5">
                <div className="flex flex-wrap justify-between gap-2">
                  <h4 className="font-heading font-bold text-concept-deep">{r.nomineeName}: {r.nomineeProfession}</h4>
                  <span className="font-mono text-[10px] uppercase tracking-wider px-2.5 py-1 rounded-full bg-concept-mist">{r.status}</span>
                </div>
                <dl className="grid sm:grid-cols-2 gap-x-6 gap-y-1.5 text-sm text-concept-ink/80 mt-3">
                  <div>Nominee: {r.nomineeEmail}{r.nomineePhone ? ` · ${r.nomineePhone}` : ''}</div>
                  <div>Organisation: {r.nomineeOrganisation || 'Not submitted'} · Experience: {r.yearsExperience} yrs</div>
                  <div>Pathway: {trackName(r.trackId)}</div>
                  <div>Profile: {r.profileLink ? <a className="font-bold text-[#DC6733] break-all" href={r.profileLink} target="_blank" rel="noreferrer">{r.profileLink}</a> : 'Not submitted'}</div>
                  <div>Recommended by: {r.recommenderName} ({r.recommenderRelationship})</div>
                  <div>Recommender contact: {r.recommenderEmail} · {r.recommenderPhone}{r.recommenderOrganisation ? ` · ${r.recommenderOrganisation}` : ''}</div>
                  <div>Nominee consent to contact: {r.nomineeConsent ? 'confirmed by recommender' : 'NOT confirmed'}</div>
                  <div>Recommender declaration: {r.declarationConsent ? 'confirmed (true/accurate/complete, no acceptance guarantee, independent review and final approval, contact for verification consented)' : 'NOT confirmed'}</div>
                  <div>Submitted: {new Date(r.createdAt).toLocaleString()}</div>
                  {r.convertedMentorId && <div>Converted mentor application: {r.convertedMentorId}</div>}
                </dl>
                <p className="text-sm text-concept-ink/75 mt-3 leading-relaxed"><b>Why recommended:</b> {r.whyRecommend}</p>
                <p className="text-sm mt-3"><b>Invite link:</b> personal and secret. Copy invite link creates a fresh 14-day, single-use link and invalidates any earlier one.</p>
                <div className="flex flex-wrap gap-2 mt-4">
                  <button type="button" onClick={() => copyInviteLink(r)} className={`${btn} bg-concept-deep text-white`}>Copy invite link</button>
                  <button type="button" onClick={() => patch('recommendations', r.id, { status: 'contacted' })} className={`${btn} bg-white border border-concept-deep/20 text-concept-deep`}>Mark contacted</button>
                  <button type="button" onClick={() => patch('recommendations', r.id, { status: 'invited' })} className={`${btn} bg-concept-green text-white`}>Mark invited</button>
                  <button type="button" onClick={() => patch('recommendations', r.id, { status: 'declined' })} className={`${btn} bg-white border border-rose-200 text-rose-700`}>Decline</button>
                  <button type="button" onClick={() => patch('recommendations', r.id, { status: 'closed' })} className={`${btn} bg-white border border-concept-deep/20 text-concept-deep`}>Close</button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {tab === 'mentees' && (
        <div className="space-y-4">
          {data.mentees.length === 0 && <p className="text-sm text-concept-ink/60">No mentee registrations yet. Next step: share /mentors/register with parents.</p>}
          {data.mentees.map(m => (
            <article key={m.id} className="bg-white rounded-3xl border border-concept-deep/10 p-5">
              <div className="flex flex-wrap justify-between gap-2">
                <h4 className="font-heading font-bold text-concept-deep">{m.firstName} {m.lastName}, {m.age}: {trackName(m.trackId)}</h4>
                <span className="font-mono text-[10px] uppercase tracking-wider px-2.5 py-1 rounded-full bg-concept-mist">{m.status}</span>
              </div>
              <dl className="grid sm:grid-cols-2 gap-x-6 gap-y-1.5 text-sm text-concept-ink/80 mt-3">
                <div>ID: {m.id}</div><div>Email: {m.email} · {m.phone}</div>
                <div>DOB: {m.dateOfBirth} · {m.gender || 'Not submitted'} · {m.city}, {m.country}</div>
                <div>School: {m.school || 'Not submitted'} · {m.classLevel || 'Not submitted'}</div>
                <div>Plan: {m.planId} · Mentor preference: {m.preferredMentorGender}</div>
                <div>Availability: {m.availability || 'Not submitted'}</div>
                <div>Interests: {m.interests || 'Not submitted'}</div>
                <div>Heard via: {m.howHeard || 'Not submitted'}</div>
                {m.isMinor && <div>Guardian: {m.guardianName} ({m.guardianRelationship}): {m.guardianEmail} · {m.guardianPhone}</div>}
                {m.isMinor && <div>Consent: {m.guardianConsent ? 'given' : 'NOT given'} · Verified: {m.consentVerifiedAt ? new Date(m.consentVerifiedAt).toLocaleString() : 'not yet'}</div>}
              </dl>
              <p className="text-sm text-concept-ink/75 mt-3"><b>Goals:</b> {m.goals}</p>
              <div className="flex flex-wrap gap-2 mt-4">
                {m.isMinor && !m.consentVerifiedAt && (
                  <button type="button" onClick={() => patch('mentees', m.id, { verifyConsent: true })} className={`${btn} bg-concept-deep text-white`}>Verify guardian consent</button>
                )}
                <button type="button" onClick={() => patch('mentees', m.id, { status: 'active' })} className={`${btn} bg-concept-green text-white`}>Mark active</button>
                <button type="button" onClick={() => patch('mentees', m.id, { status: 'paused' })} className={`${btn} bg-white border border-concept-deep/20 text-concept-deep`}>Pause</button>
              </div>
            </article>
          ))}
        </div>
      )}

      {tab === 'bookings' && (
        <div className="space-y-4">
          {data.bookings.length === 0 && <p className="text-sm text-concept-ink/60">No session bookings yet.</p>}
          {data.bookings.map(b => (
            <article key={b.id} className="bg-white rounded-3xl border border-concept-deep/10 p-5">
              <div className="flex flex-wrap justify-between gap-2">
                <h4 className="font-heading font-bold text-concept-deep">{b.menteeName} × {b.mentorName}</h4>
                <span className="font-mono text-[10px] uppercase tracking-wider px-2.5 py-1 rounded-full bg-concept-mist">{b.status}</span>
              </div>
              <p className="text-sm text-concept-ink/80 mt-2">
                {new Date(b.startsAt).toLocaleString()} · {b.durationMinutes} min · {trackName(b.trackId)} · {b.planId} · ₦{(b.priceNgn || 0).toLocaleString()}
              </p>
              {b.notes && <p className="text-sm text-concept-ink/70 mt-1">Focus: {b.notes}</p>}
              {b.meetingLink && <p className="text-sm mt-1 break-all">Link: {b.meetingLink}</p>}
              <BookingActions booking={b} patch={patch} btn={btn} />
            </article>
          ))}
        </div>
      )}
    </div>
  );
}

function MentorDeclarationAdmin({ mentor, patch, btn }) {
  const declaration = mentor.safeguardingDeclaration || {};
  const representative = declaration.representative || {};
  const [representativeName, setRepresentativeName] = useState('');
  return (
    <section className="mt-4 rounded-2xl border border-concept-deep/10 bg-concept-mist/50 p-4 space-y-2">
      <h5 className="font-heading font-bold text-concept-deep">Mentor Commitment and Safeguarding Declaration</h5>
      <dl className="grid sm:grid-cols-2 gap-x-6 gap-y-1.5 text-sm text-concept-ink/80">
        <div>Declaration accepted: {declaration.acknowledged ? 'Yes' : 'NOT accepted'}</div>
        <div>Mandatory boundaries acknowledged: {declaration.boundariesAcknowledged ? 'Yes' : 'NOT acknowledged'}</div>
        <div>Typed full name: {declaration.signatureName || mentor.safeguardingDeclarationSignatureName || 'Not submitted'}</div>
        <div>Declaration date: {declaration.date || mentor.safeguardingDeclarationDate || 'Not submitted'}</div>
        <div>Declaration version: {declaration.version || 'Not submitted'}</div>
        <div>Accepted at: {declaration.acceptedAt ? new Date(declaration.acceptedAt).toLocaleString() : 'Not recorded'}</div>
        <div>Mentors Connect Representative: {representative.status === 'signed'
          ? `${representative.name} · signed ${representative.signedAt ? new Date(representative.signedAt).toLocaleString() : ''}`
          : 'Pending countersignature after approval'}</div>
      </dl>
      {declaration.acknowledged && mentor.status === 'approved' && representative.status !== 'signed' && (
        <div className="flex flex-col sm:flex-row gap-2 pt-2">
          <input
            value={representativeName}
            onChange={e => setRepresentativeName(e.target.value)}
            placeholder="Mentors Connect Representative full name"
            className="flex-1 min-h-[48px] rounded-xl border border-concept-deep/20 bg-white px-3.5 text-sm outline-none focus:border-[#DC6733]"
          />
          <button
            type="button"
            disabled={!representativeName.trim()}
            onClick={() => patch('mentors', mentor.id, { safeguardingDeclarationRepresentativeName: representativeName.trim() })}
            className={`${btn} bg-concept-deep text-white disabled:opacity-50`}
          >
            Countersign declaration
          </button>
        </div>
      )}
    </section>
  );
}

const EMPTY_MENTOR = {
  firstName: '', lastName: '', email: '', phone: '', age: '', country: 'Nigeria', city: '',
  headline: '', profession: '', organisation: '', yearsExperience: '', trackId: '', trackIds: [],
  expertise: '', bio: '', qualifications: '', portfolioUrl: '', portfolioWorks: '',
  socialLinks: {}, linkedin: '', languages: '', availabilityCalendar: {}, availability: '',
  timezone: 'Africa/Lagos', bankName: '', accountNumber: '', interviewAnswers: {},
  introVideoUrl: '', introVideoDurationSeconds: '',
  maxMentees: 3, referenceName: '', referenceContact: '', photoUrl: '', cvUrl: '', cvFileName: '', identityDocumentType: 'National ID / Passport', identityDocumentRef: '', references: [{name:'',relationship:'',contact:''},{name:'',relationship:'',contact:''}],
  status: 'pending', featured: false,
  codeOfConductAck: true, safeguardingAck: true,
  safeguardingDeclarationAck: false,
  safeguardingDeclarationSignatureName: '',
  safeguardingDeclarationDate: lagosToday(),
  vetting: { idChecked: false, referenceChecked: false, interviewDone: false, safeguardingSigned: false },
};

const MENTOR_INPUT_CLS = 'w-full min-h-[48px] rounded-xl border border-concept-deep/20 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-[#DC6733]';
const MENTOR_LABEL_CLS = 'block text-xs font-bold uppercase tracking-wider text-concept-deep mb-1.5';

// Declared at module level (not inside MentorEditor's render) so React
// does not remount the wrapped input on every keystroke.
function MentorField({ label, name, errors, children }) {
  return (
    <label className="block"><span className={MENTOR_LABEL_CLS}>{label}</span>{children}
      {errors[name] && <span className="block text-xs text-rose-600 mt-1">{errors[name]}</span>}</label>
  );
}

// Add/edit form. Photo: upload from device (resized in-browser to max
// 1000px JPEG, stored via the platform /api/upload public-media path)
// or paste an image URL. Preview shows exactly what the card will use.
function MentorEditor({ token, mentor, onCancel, onSaved }) {
  const [form, setForm] = useState(() => mentor
    ? { ...EMPTY_MENTOR, ...mentor,
        trackId: mentor.trackId || (mentor.trackIds || [])[0] || '',
        socialLinks: { ...(mentor.socialLinks || {}), ...(mentor.linkedin && !mentor.socialLinks?.linkedin ? { linkedin: mentor.linkedin } : {}) },
        interviewAnswers: { ...(mentor.interviewAnswers || {}) },
        safeguardingDeclarationAck: mentor.safeguardingDeclaration?.acknowledged === true,
        safeguardingDeclarationSignatureName: mentor.safeguardingDeclaration?.signatureName || mentor.safeguardingDeclarationSignatureName || '',
        safeguardingDeclarationDate: mentor.safeguardingDeclaration?.date || mentor.safeguardingDeclarationDate || lagosToday(),
        availabilityCalendar: { ...(mentor.availabilityCalendar || {}) },
        vetting: { ...EMPTY_MENTOR.vetting, ...(mentor.vetting || {}) } }
    : EMPTY_MENTOR);
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const set = (k) => (e) => setForm(f => ({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  const text = (label, name, props = {}) => (
    <MentorField label={label} name={name} errors={errors}><input className={MENTOR_INPUT_CLS} value={form[name] || ''} onChange={set(name)} {...props} /></MentorField>
  );

  const setSocial = (k) => (e) => setForm(f => ({ ...f, socialLinks: { ...f.socialLinks, [k]: e.target.value } }));
  const setAnswer = (k) => (e) => setForm(f => ({ ...f, interviewAnswers: { ...f.interviewAnswers, [k]: e.target.value } }));
  const toggleSlot = (day, slot) => setForm(f => {
    const daySlots = f.availabilityCalendar[day] || [];
    const next = daySlots.includes(slot) ? daySlots.filter(x => x !== slot) : [...daySlots, slot];
    return { ...f, availabilityCalendar: { ...f.availabilityCalendar, [day]: next } };
  });
  const uploadVideo = async (file) => {
    if (!file) return;
    setUploading(true); setFormError('');
    try {
      if (file.size > MENTOR_VIDEO_MAX_BYTES) throw new Error('That video is over the 100MB upload limit: record at 720p or compress it and try again.');
      const seconds = await probeVideoDuration(file);
      const verdict = checkVideoDuration(seconds);
      if (!verdict.ok) throw new Error(verdict.message);
      const url = await uploadMentorMedia(file, 'video');
      setForm(f => ({ ...f, introVideoUrl: url, introVideoDurationSeconds: Math.round(seconds * 10) / 10 }));
    } catch (e) { setFormError(e.message || 'Video upload failed.'); }
    finally { setUploading(false); }
  };

  const uploadPhoto = async (file) => {
    if (!file) return;
    setUploading(true); setFormError('');
    try {
      const bitmap = await createImageBitmap(file);
      const scale = Math.min(1, 1000 / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(bitmap.width * scale);
      canvas.height = Math.round(bitmap.height * scale);
      canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const fileData = canvas.toDataURL('image/jpeg', 0.86);
      const r = await fetch('/api/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ fileData, fileName: `mentor-${Date.now()}.jpg`, fileType: 'image/jpeg' }),
      });
      const d = await r.json();
      if (!r.ok || !d.url) throw new Error(d.error || 'Photo upload failed.');
      setForm(f => ({ ...f, photoUrl: d.url }));
    } catch (e) { setFormError(e.message || 'Photo upload failed: try a JPG/PNG photo.'); }
    finally { setUploading(false); }
  };

  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setFormError(''); setErrors({});
    try {
      const r = await fetch(mentor ? `/api/mentorship/admin/mentors/${mentor.id}` : '/api/mentorship/admin/mentors', {
        method: mentor ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ ...form, age: Number(form.age), trackIds: form.trackId ? [form.trackId] : [], yearsExperience: Number(form.yearsExperience), introVideoDurationSeconds: Number(form.introVideoDurationSeconds) || null, maxMentees: Number(form.maxMentees) || 3 }),
      });
      const d = await r.json();
      if (!r.ok) { setErrors(d.fields || {}); setFormError(d.error || 'Save failed.'); return; }
      onSaved(mentor ? `Saved ${form.firstName} ${form.lastName}.` : `Added ${form.firstName} ${form.lastName} (${form.status}).`);
    } catch { setFormError('Network error: please try again.'); }
    finally { setBusy(false); }
  };

  return (
    <form onSubmit={submit} className="bg-white rounded-3xl border-2 border-[#DC6733]/40 p-5 space-y-4">
      <h4 className="font-heading font-extrabold text-lg text-concept-deep">{mentor ? `Edit mentor: ${mentor.firstName} ${mentor.lastName}` : 'Add mentor'}</h4>
      {formError && <p className="bg-rose-50 border border-rose-200 text-rose-700 rounded-2xl px-4 py-3 text-sm">{formError}</p>}
      <div className="flex flex-wrap items-center gap-4">
        {form.photoUrl
          ? <img src={form.photoUrl} alt="Mentor" className="w-24 h-24 rounded-3xl object-cover object-top" />
          : <span className="w-24 h-24 rounded-3xl bg-concept-mist flex items-center justify-center text-xs font-bold text-concept-deep text-center px-2">No photo yet</span>}
        <div className="space-y-2 min-w-[220px] flex-1">
          <label className="inline-flex min-h-[48px] items-center px-5 rounded-full bg-concept-deep text-white text-sm font-bold cursor-pointer">
            {uploading ? 'Uploading…' : 'Upload photo'}
            <input type="file" accept="image/jpeg,image/png,image/webp" className="hidden" disabled={uploading}
              onChange={e => uploadPhoto(e.target.files?.[0])} />
          </label>
          <input className={MENTOR_INPUT_CLS} value={form.photoUrl || ''} onChange={set('photoUrl')} placeholder="…or paste photo URL" />
          {form.photoUrl && <button type="button" onClick={() => setForm(f => ({ ...f, photoUrl: '' }))} className="text-sm font-bold text-rose-700 cursor-pointer">Remove photo</button>}
        </div>
      </div>
      <div className="grid sm:grid-cols-2 gap-4">
        {text('First name *', 'firstName')}{text('Last name *', 'lastName')}
        {text('Email *', 'email', { type: 'email' })}{text('Phone / WhatsApp *', 'phone')}
        {text('Headline (shown on card) *', 'headline')}{text('Profession *', 'profession')}
        {text('Organisation', 'organisation')}{text('Years of experience *', 'yearsExperience', { type: 'number', min: 2 })}
        {text('City', 'city')}{text('Country', 'country')}
        {text('Expertise', 'expertise')}{text('Qualifications', 'qualifications')}
        {text(`Age (mentors are ${MENTOR_MIN_AGE}+) *`, 'age', { type: 'number', min: MENTOR_MIN_AGE, max: 100 })}
        {text('Languages', 'languages')}
        {text('Portfolio link', 'portfolioUrl')}{text('Timezone', 'timezone')}
        {text('Bank name *', 'bankName')}{text('Account number *', 'accountNumber', { inputMode: 'numeric' })}
        {text('Max mentees', 'maxMentees', { type: 'number', min: 1, max: 20 })}
        {text('Referee name *', 'referenceName')}{text('Referee contact *', 'referenceContact')}
        {text('C.V. URL * (PDF/DOC)', 'cvUrl')}{text('C.V. file name', 'cvFileName')}
        {text('Identity document type *', 'identityDocumentType')}{text('Identity document reference *', 'identityDocumentRef')}
      </div>
      <div className="space-y-2">
        <span className={MENTOR_LABEL_CLS}>References (minimum 2 required) *</span>
        {(form.references && form.references.length ? form.references : [{name:'',relationship:'',contact:''},{name:'',relationship:'',contact:''}]).map((r, i) => (
          <div key={i} className="grid sm:grid-cols-3 gap-2">
            {['name','relationship','contact'].map(k => (
              <input key={k} className={MENTOR_INPUT_CLS} placeholder={`Reference ${i+1} ${k}`} value={r[k] || ''}
                onChange={e => setForm(f => { const refs=[...(f.references?.length?f.references:[{name:'',relationship:'',contact:''},{name:'',relationship:'',contact:''}])]; refs[i]={...refs[i],[k]:e.target.value}; return {...f,references:refs}; })} />
            ))}
          </div>
        ))}
        {errors.references && <span className="block text-xs text-rose-600">{errors.references}</span>}
      </div>
      <MentorField label="Portfolio works" name="portfolioWorks" errors={errors}>
        <textarea className={`${MENTOR_INPUT_CLS} min-h-[70px]`} value={form.portfolioWorks || ''} onChange={set('portfolioWorks')} />
      </MentorField>
      <div>
        <span className={MENTOR_LABEL_CLS}>Social / LinkedIn profile * (at least one)</span>
        <div className="grid sm:grid-cols-2 gap-4">
          {[['linkedin', 'LinkedIn'], ['instagram', 'Instagram'], ['x', 'X (Twitter)'], ['facebook', 'Facebook']].map(([k, label]) => (
            <MentorField key={k} label={label} name="socialLinks" errors={{}}>
              <input className={MENTOR_INPUT_CLS} value={form.socialLinks[k] || ''} onChange={setSocial(k)} />
            </MentorField>
          ))}
        </div>
        {errors.socialLinks && <span className="block text-xs text-rose-600 mt-1">{errors.socialLinks}</span>}
      </div>
      <div>
        <span className={MENTOR_LABEL_CLS}>Weekly availability calendar *</span>
        <div className="space-y-3 max-h-[300px] overflow-y-auto pr-2 border border-concept-deep/10 rounded-2xl p-4">
          {MENTOR_AVAILABILITY_DAYS.map(day => (
            <div key={day}>
              <span className="font-heading font-bold text-xs text-concept-deep block mb-1.5">{day}</span>
              <div className="flex flex-wrap gap-1.5">
                {MENTOR_AVAILABILITY_SLOTS.map(slot => {
                  const selected = (form.availabilityCalendar[day] || []).includes(slot);
                  return (
                    <button key={slot} type="button" aria-pressed={selected} onClick={() => toggleSlot(day, slot)}
                      className={`min-h-[36px] px-3 rounded-lg border text-[11px] font-mono cursor-pointer ${selected ? 'bg-[#DC6733] text-white border-[#DC6733] font-bold' : 'bg-white border-concept-deep/15 text-concept-ink/70'}`}>
                      {slot}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
        {errors.availabilityCalendar && <span className="block text-xs text-rose-600 mt-1">{errors.availabilityCalendar}</span>}
      </div>
      <div className="space-y-4">
        <span className={MENTOR_LABEL_CLS}>Interview questions *</span>
        {MENTOR_INTERVIEW_QUESTIONS.map(({ key, question }, i) => (
          <MentorField key={key} label={`${i + 1}. ${question}`} name={`interviewAnswers.${key}`} errors={errors}>
            <textarea className={`${MENTOR_INPUT_CLS} min-h-[70px]`} value={form.interviewAnswers[key] || ''} onChange={setAnswer(key)} />
          </MentorField>
        ))}
      </div>
      <div className="space-y-2">
        <span className={MENTOR_LABEL_CLS}>1-minute intro video *</span>
        {form.introVideoUrl && <video src={form.introVideoUrl} controls className="w-full max-w-md rounded-2xl bg-black" />}
        <label className="inline-flex min-h-[48px] items-center px-5 rounded-full bg-concept-deep text-white text-sm font-bold cursor-pointer">
          {uploading ? 'Uploading…' : form.introVideoUrl ? 'Replace intro video' : 'Upload 1-minute intro video'}
          <input type="file" accept="video/mp4,video/webm,video/quicktime,.mov,.m4v" className="hidden" disabled={uploading}
            onChange={e => { uploadVideo(e.target.files?.[0]); e.target.value = ''; }} />
        </label>
        {errors.introVideoUrl && <span className="block text-xs text-rose-600">{errors.introVideoUrl}</span>}
      </div>
      <MentorField label="Bio * (at least 120 characters)" name="bio" errors={errors}>
        <textarea className={`${MENTOR_INPUT_CLS} min-h-[110px]`} value={form.bio || ''} onChange={set('bio')} />
      </MentorField>
      <div>
        <span className={MENTOR_LABEL_CLS}>Pathway: choose ONE *</span>
        <div className="flex flex-wrap gap-2">
          {MENTOR_TRACKS.map(t => {
            const on = form.trackId === t.id;
            return (
              <button key={t.id} type="button" aria-pressed={on}
                onClick={() => setForm(f => ({ ...f, trackId: t.id, trackIds: [t.id] }))}
                className={`min-h-[44px] px-4 rounded-full text-xs font-bold cursor-pointer ${on ? 'bg-[#DC6733] text-white' : 'bg-white border border-concept-deep/20 text-concept-deep'}`}>
                {on ? '✓ ' : ''}{t.name}
              </button>
            );
          })}
        </div>
        {errors.trackIds && <span className="block text-xs text-rose-600 mt-1">{errors.trackIds}</span>}
      </div>
      <fieldset className="rounded-2xl border border-concept-deep/10 p-4 space-y-4">
        <legend className="px-2 text-xs font-bold uppercase tracking-wider text-concept-deep">Safeguarding declaration</legend>
        <p className="text-sm text-concept-ink/70">Record only a declaration the mentor has personally read and signed. The representative countersignature stays pending until after approval.</p>
        <div className="grid sm:grid-cols-2 gap-4">
          {text('Typed full name (electronic signature) *', 'safeguardingDeclarationSignatureName')}
          {text('Declaration date *', 'safeguardingDeclarationDate', { type: 'date', max: lagosToday() })}
        </div>
        <label className="flex gap-3 text-sm text-concept-ink/80 cursor-pointer leading-relaxed">
          <input type="checkbox" checked={!!form.safeguardingDeclarationAck} onChange={set('safeguardingDeclarationAck')} className="mt-0.5 w-5 h-5 shrink-0" />
          <span>Mentor has read, understands and agrees to the mandatory mentor boundaries and the Mentor Commitment and Safeguarding Declaration. *</span>
        </label>
        {errors.safeguardingDeclarationAck && <span className="block text-xs text-rose-600">{errors.safeguardingDeclarationAck}</span>}
        <p className="text-sm text-concept-ink/60">Mentors Connect Representative: {mentor?.safeguardingDeclaration?.representative?.status === 'signed' ? mentor.safeguardingDeclaration.representative.name : 'Pending countersignature after approval'}</p>
      </fieldset>
      <div className="grid sm:grid-cols-2 gap-4">
        <MentorField label="Status" name="status" errors={errors}>
          <select className={MENTOR_INPUT_CLS} value={form.status} onChange={set('status')}>
            {MENTOR_STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
          </select>
        </MentorField>
        <label className="flex items-center gap-2.5 min-h-[48px] text-sm font-semibold text-concept-deep cursor-pointer">
          <input type="checkbox" checked={!!form.featured} onChange={set('featured')} className="w-5 h-5" /> Featured mentor
        </label>
      </div>
      <div>
        <span className={MENTOR_LABEL_CLS}>Vetting (all four required before Approved)</span>
        <div className="flex flex-wrap gap-2">
          {[['idChecked', 'ID checked'], ['referenceChecked', 'Referee checked'], ['interviewDone', 'Interview done'], ['safeguardingSigned', 'Safeguarding signed']].map(([k, label]) => (
            <button key={k} type="button"
              onClick={() => setForm(f => ({ ...f, vetting: { ...f.vetting, [k]: !f.vetting[k] } }))}
              className={`min-h-[44px] px-4 rounded-full text-xs font-bold cursor-pointer ${form.vetting[k] ? 'bg-concept-green text-white' : 'bg-white border border-concept-deep/20 text-concept-deep'}`}>
              {form.vetting[k] ? '✓ ' : ''}{label}
            </button>
          ))}
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy || uploading} className="min-h-[50px] px-6 rounded-full bg-[#DC6733] text-white text-sm font-bold cursor-pointer disabled:opacity-50">
          {busy ? 'Saving…' : mentor ? 'Save mentor' : 'Add mentor'}
        </button>
        <button type="button" onClick={onCancel} className="min-h-[50px] px-6 rounded-full bg-white border border-concept-deep/20 text-concept-deep text-sm font-bold cursor-pointer">Cancel</button>
      </div>
    </form>
  );
}

function BookingActions({ booking, patch, btn }) {
  const [link, setLink] = useState(booking.meetingLink || '');
  const [summary, setSummary] = useState(booking.sessionSummary || '');
  return (
    <div className="mt-4 space-y-3">
      <input value={link} onChange={e => setLink(e.target.value)} placeholder="Scheduled session link (Meet/Zoom)"
        className="w-full min-h-[48px] rounded-xl border border-concept-deep/20 px-3.5 text-sm outline-none focus:border-concept-green" />
      <textarea value={summary} onChange={e => setSummary(e.target.value)} placeholder="Session summary + goals (sent to parent/guardian)"
        className="w-full min-h-[80px] rounded-xl border border-concept-deep/20 px-3.5 py-2.5 text-sm outline-none focus:border-concept-green" />
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={() => patch('bookings', booking.id, { status: 'confirmed', meetingLink: link, guardianNotified: true })} className={`${btn} bg-concept-deep text-white`}>Confirm + notify guardian</button>
        <button type="button" onClick={() => patch('bookings', booking.id, { status: 'completed', sessionSummary: summary })} className={`${btn} bg-concept-green text-white`}>Mark completed</button>
        <button type="button" onClick={() => patch('bookings', booking.id, { status: 'cancelled' })} className={`${btn} bg-white border border-rose-200 text-rose-700`}>Cancel</button>
        <button type="button" onClick={() => patch('bookings', booking.id, { status: 'no_show' })} className={`${btn} bg-white border border-concept-deep/20 text-concept-deep`}>No-show</button>
      </div>
    </div>
  );
}
