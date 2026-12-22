import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, buildIcs, formatWhen, type Meeting } from '../api';
import { useOrg } from '../components/AppShell';
import { OpenVenueModal } from '../components/OpenVenueModal';
import { RegistrationsModal } from '../components/RegistrationsModal';
import { ScheduleModal } from '../components/ScheduleModal';

function downloadIcs(m: Meeting) {
  const blob = new Blob([buildIcs(m)], { type: 'text/calendar' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${m.title.replace(/[^a-z0-9]+/gi, '-').toLowerCase() || 'meeting'}.ics`;
  a.click();
  URL.revokeObjectURL(url);
}

export function DashboardPage() {
  const { details } = useOrg();
  const orgId = details.org.id;
  const navigate = useNavigate();
  const [scope, setScope] = useState<'upcoming' | 'past'>('upcoming');
  const [meetings, setMeetings] = useState<Meeting[] | null>(null);
  const [scheduling, setScheduling] = useState(false);
  // "Hold an event" in the venue builder comes here with its venue.
  const [params, setParams] = useSearchParams();
  const [startIn] = useState(() => params.get('open') ?? undefined);
  const [opening, setOpening] = useState(Boolean(startIn));
  useEffect(() => {
    if (params.has('open')) setParams({}, { replace: true });
  }, [params, setParams]);
  const [editing, setEditing] = useState<Meeting | null>(null);
  const [regs, setRegs] = useState<Meeting | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await api<{ meetings: Meeting[] }>(`/orgs/${orgId}/meetings?scope=${scope}`);
    setMeetings(res.meetings);
  }, [orgId, scope]);

  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, [load]);

  const copy = async (m: Meeting) => {
    await navigator.clipboard.writeText(m.eventUrl ?? m.joinUrl);
    setCopied(m.id);
    setTimeout(() => setCopied(null), 1500);
  };

  const cancel = async (m: Meeting) => {
    if (!confirm(`Cancel "${m.title}"? People with the link will no longer be able to join.`)) return;
    await api(`/meetings/${m.code}`, { method: 'DELETE' });
    await load();
  };

  return (
    <div className="stack">
      <div className="row spread">
        <h1 style={{ margin: 0 }}>Events</h1>
        <div className="row">
          <button className="btn" onClick={() => setScheduling(true)}>Schedule</button>
          <button className="btn btn-primary" onClick={() => setOpening(true)}>Open a venue now</button>
        </div>
      </div>
      {details.org.effectivePlan === 'free' && (
        <p className="small muted" style={{ margin: 0 }}>
          Free plan: up to {details.limits.delegatesPerEvent} delegates per event, no time limit.{' '}
          {details.role !== 'member' && <a href={`/app/${orgId}/billing`}>See plans and one-off unlocks</a>}
        </p>
      )}
      {error && <div className="error">{error}</div>}
      <div className="card">
        <div className="row" style={{ marginBottom: '0.5rem' }}>
          <button className={`btn btn-sm ${scope === 'upcoming' ? 'btn-primary' : ''}`} onClick={() => setScope('upcoming')}>Upcoming</button>
          <button className={`btn btn-sm ${scope === 'past' ? 'btn-primary' : ''}`} onClick={() => setScope('past')}>Past</button>
        </div>
        {meetings === null ? (
          <p className="muted">Loading…</p>
        ) : meetings.length === 0 ? (
          <p className="muted">{scope === 'upcoming' ? 'No upcoming events. Open a venue now or schedule one for later.' : 'No past events yet.'}</p>
        ) : (
          meetings.map((m) => (
            <div className="meeting-item" key={m.id}>
              <div>
                <div className="row" style={{ gap: '0.5rem' }}>
                  {m.coverUrl && <img className="meeting-thumb" src={m.coverUrl} alt="" />}
                  <strong>{m.title}</strong>
                  {m.status === 'live' && <span className="badge badge-live">Live</span>}
                  {m.status === 'cancelled' && <span className="badge">Cancelled</span>}
                </div>
                <div className="small muted">
                  {formatWhen(m.scheduledStart)} · {m.durationMinutes} min · {m.code}
                  {m.hostName ? ` · Host: ${m.hostName}` : ''}
                </div>
              </div>
              {m.status !== 'cancelled' && (
                <div className="row">
                  <a className="btn btn-sm" href={`/e/${m.code}`} target="_blank" rel="noreferrer">Event page</a>
                  <button className="btn btn-sm" onClick={() => copy(m)} title="Copy the event page link to share">{copied === m.id ? 'Copied!' : 'Copy link'}</button>
                  <button className="btn btn-sm" onClick={() => setRegs(m)}>Registrations</button>
                  {(m.status === 'live' || m.status === 'ended') && <Link className="btn btn-sm" to={`/report/${m.code}`}>Report</Link>}
                  {scope === 'upcoming' && <button className="btn btn-sm" onClick={() => setEditing(m)}>Edit</button>}
                  <button className="btn btn-sm" onClick={() => downloadIcs(m)} title="Add to calendar">📅</button>
                  {scope === 'upcoming' && <button className="btn btn-sm btn-danger" onClick={() => cancel(m)}>Cancel</button>}
                  <button className="btn btn-sm btn-primary" onClick={() => navigate(`/m/${m.code}`)}>{m.status === 'live' ? 'Enter venue' : 'Open venue'}</button>
                </div>
              )}
            </div>
          ))
        )}
      </div>
      {opening && <OpenVenueModal details={details} start={startIn} onClose={() => setOpening(false)} />}
      {regs && <RegistrationsModal meeting={regs} onClose={() => setRegs(null)} />}
      {editing && (
        <ScheduleModal
          orgId={orgId}
          meeting={editing}
          onClose={() => setEditing(null)}
          onCreated={async () => {
            setEditing(null);
            await load();
          }}
        />
      )}
      {scheduling && (
        <ScheduleModal
          orgId={orgId}
          onClose={() => setScheduling(false)}
          onCreated={async () => {
            setScheduling(false);
            setScope('upcoming');
            await load();
          }}
        />
      )}
    </div>
  );
}
