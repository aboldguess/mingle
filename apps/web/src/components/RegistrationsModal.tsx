import { useCallback, useEffect, useState } from 'react';
import { api, type Meeting } from '../api';

interface Registration {
  id: string;
  name: string;
  email: string;
  answers: string[];
  createdAt: string;
}

/** The organiser's list of who registered, with their answers and a CSV export. */
export function RegistrationsModal({ meeting, onClose }: { meeting: Meeting; onClose: () => void }) {
  const [data, setData] = useState<{ registrations: Registration[]; questions: string[]; capacity: number | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    api<{ registrations: Registration[]; questions: string[]; capacity: number | null }>(`/meetings/${meeting.code}/registrations`)
      .then(setData)
      .catch((e) => setError((e as Error).message));
  }, [meeting.code]);
  useEffect(load, [load]);

  const csv = () => {
    if (!data) return;
    const q = (v: string) => `"${v.replace(/"/g, '""')}"`;
    const body = [['Name', 'Email', ...data.questions, 'Registered'].map(q).join(','), ...data.registrations.map((r) => [r.name, r.email, ...data.questions.map((_, i) => r.answers[i] ?? ''), r.createdAt].map(q).join(','))].join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([body], { type: 'text/csv' }));
    a.download = `${meeting.title.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-registrations.csv`;
    a.click();
  };
  const remove = async (r: Registration) => {
    if (!confirm(`Remove ${r.name}'s registration?`)) return;
    await api(`/meetings/${meeting.code}/registrations/${r.id}`, { method: 'DELETE' });
    load();
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="card modal modal-wide stack" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Registrations">
        <div className="row spread">
          <h2 style={{ margin: 0 }}>Registrations · {meeting.title}</h2>
          <button className="btn btn-sm" onClick={onClose} aria-label="Close">✕</button>
        </div>
        {error && <div className="error">{error}</div>}
        {!data ? (
          <p className="muted">Loading…</p>
        ) : data.registrations.length === 0 ? (
          <p className="muted">Nobody yet. Share the event page: <a href={`/e/${meeting.code}`} target="_blank" rel="noreferrer">{window.location.origin}/e/{meeting.code}</a></p>
        ) : (
          <>
            <div className="row spread">
              <span className="muted small">
                {data.registrations.length}
                {data.capacity ? ` of ${data.capacity}` : ''} registered
              </span>
              <button className="btn btn-sm" onClick={csv}>Download CSV</button>
            </div>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Email</th>
                    {data.questions.map((q) => <th key={q}>{q}</th>)}
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {data.registrations.map((r) => (
                    <tr key={r.id}>
                      <td>{r.name}</td>
                      <td>{r.email}</td>
                      {data.questions.map((_, i) => <td key={i}>{r.answers[i]}</td>)}
                      <td><button className="btn btn-sm btn-danger" onClick={() => void remove(r)}>Remove</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
