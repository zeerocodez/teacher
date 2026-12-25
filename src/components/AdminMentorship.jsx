import { useEffect, useState } from 'react';
import { MENTOR_TRACKS } from '../utils/mentorship';

// Admin vetting for Mentors Connect: every submitted field visible,
// grouped as collected. Approval is gated server-side on the four
// vetting checks; consent verification unlocks under-18 booking.
export default function AdminMentorship({ token }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState('mentors');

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
    if (!r.ok) { setError(d.error || 'Update failed'); return; }
    load();
  };

  if (error && !data) return <p className="text-sm text-rose-600">{error}</p>;
  if (!data) return <p className="text-sm text-concept-ink/60">Loading mentorship queues…</p>;
  const trackName = (id) => MENTOR_TRACKS.find(t => t.id === id)?.name || id;
  const btn = 'min-h-[44px] px-4 rounded-full text-xs font-bold cursor-pointer';

  return (
    <div className="space-y-5">
      <div>
        <h3 className="font-heading font-extrabold text-xl text-concept-deep">Mentors Connect</h3>
        <p className="text-xs text-concept-ink/60 mt-1">
          {data.mentors.filter(m => m.status === 'pending').length} mentor applications waiting ·{' '}
          {data.mentees.filter(m => m.status === 'consent_pending').length} guardian consents to verify ·{' '}
          {data.bookings.filter(b => b.status === 'pending_confirmation').length} bookings to confirm
        </p>
      </div>
      {error && <p className="bg-rose-50 border border-rose-200 text-rose-700 rounded-2xl px-4 py-3 text-sm">{error}</p>}
      <div className="flex flex-wrap gap-2">
        {[['mentors', `Mentors (${data.mentors.length})`], ['mentees', `Mentees (${data.mentees.length})`], ['bookings', `Bookings (${data.bookings.length})`]].map(([id, label]) => (
          <button key={id} type="button" onClick={() => setTab(id)}
            className={`${btn} ${tab === id ? 'bg-concept-green text-white' : 'bg-white border border-concept-deep/15 text-concept-deep'}`}>{label}</button>
        ))}
      </div>

      {tab === 'mentors' && (
        <div className="space-y-4">
          {data.mentors.length === 0 && <p className="text-sm text-concept-ink/60">No mentor applications yet. Next step: share the Apply as Mentor link (/mentors/apply).</p>}
          {data.mentors.map(m => (
            <article key={m.id} className="bg-white rounded-3xl border border-concept-deep/10 p-5">
              <div className="flex flex-wrap justify-between gap-2">
                <h4 className="font-heading font-bold text-concept-deep">{m.firstName} {m.lastName} — {m.headline}</h4>
                <span className="font-mono text-[10px] uppercase tracking-wider px-2.5 py-1 rounded-full bg-concept-mist">{m.status}</span>
              </div>
              <dl className="grid sm:grid-cols-2 gap-x-6 gap-y-1.5 text-sm text-concept-ink/80 mt-3">
                <div>Email: {m.email}</div><div>Phone: {m.phone}</div>
                <div>Profession: {m.profession} · {m.organisation || '—'}</div>
                <div>Experience: {m.yearsExperience} yrs · {m.city}, {m.country}</div>
                <div>Tracks: {(m.trackIds || []).map(trackName).join(', ')}</div>
                <div>Availability: {m.availability || 'Not submitted'} · Max mentees: {m.maxMentees}</div>
                <div>Expertise: {m.expertise || 'Not submitted'}</div>
                <div>Qualifications: {m.qualifications || 'Not submitted'}</div>
                <div>LinkedIn: {m.linkedin || 'Not submitted'}</div>
                <div>Languages: {m.languages || 'Not submitted'}</div>
                <div>Referee: {m.referenceName} — {m.referenceContact}</div>
                <div>Applied: {new Date(m.createdAt).toLocaleString()}</div>
              </dl>
              <p className="text-sm text-concept-ink/75 mt-3 leading-relaxed">{m.bio}</p>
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
              </div>
            </article>
          ))}
        </div>
      )}

      {tab === 'mentees' && (
        <div className="space-y-4">
          {data.mentees.length === 0 && <p className="text-sm text-concept-ink/60">No mentee registrations yet. Next step: share /mentors/register with parents.</p>}
          {data.mentees.map(m => (
            <article key={m.id} className="bg-white rounded-3xl border border-concept-deep/10 p-5">
              <div className="flex flex-wrap justify-between gap-2">
                <h4 className="font-heading font-bold text-concept-deep">{m.firstName} {m.lastName}, {m.age} — {trackName(m.trackId)}</h4>
                <span className="font-mono text-[10px] uppercase tracking-wider px-2.5 py-1 rounded-full bg-concept-mist">{m.status}</span>
              </div>
              <dl className="grid sm:grid-cols-2 gap-x-6 gap-y-1.5 text-sm text-concept-ink/80 mt-3">
                <div>ID: {m.id}</div><div>Email: {m.email} · {m.phone}</div>
                <div>DOB: {m.dateOfBirth} · {m.gender || '—'} · {m.city}, {m.country}</div>
                <div>School: {m.school || 'Not submitted'} · {m.classLevel || '—'}</div>
                <div>Plan: {m.planId} · Mentor preference: {m.preferredMentorGender}</div>
                <div>Availability: {m.availability || 'Not submitted'}</div>
                <div>Interests: {m.interests || 'Not submitted'}</div>
                <div>Heard via: {m.howHeard || 'Not submitted'}</div>
                {m.isMinor && <div>Guardian: {m.guardianName} ({m.guardianRelationship}) — {m.guardianEmail} · {m.guardianPhone}</div>}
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
