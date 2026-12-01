import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../api';
import { useSite } from '../site';

interface Connection {
  id: string;
  name: string;
  color: string | null;
}

/**
 * The end of an event, for guests: "Keep the people you met". One email
 * field; the link we send makes a password-free account and moves the cards
 * people handed them onto it.
 */
export function SavePassport({ defaultName = '' }: { defaultName?: string }) {
  const site = useSite();
  const [people, setPeople] = useState<Connection[] | null>(null);
  const [email, setEmail] = useState('');
  const [name, setName] = useState(defaultName);
  const [state, setState] = useState<'idle' | 'busy' | 'sent'>('idle');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<{ connections: Connection[] }>('/connections')
      .then((r) => setPeople(r.connections))
      .catch(() => setPeople([]));
  }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setState('busy');
    setError(null);
    try {
      await api('/passport/save', { body: { email, name: name || 'Guest' } });
      setState('sent');
    } catch (err) {
      setError((err as Error).message);
      setState('idle');
    }
  };

  const n = people?.length ?? 0;
  return (
    <form className="save-passport stack" onSubmit={submit}>
      <div className="row" style={{ gap: '0.6rem', alignItems: 'center', flexWrap: 'nowrap' }}>
        <div className="passport-stamp" aria-hidden>🛂</div>
        <div>
          <strong>{n > 0 ? `Keep the ${n === 1 ? 'person' : `${n} people`} you met` : 'Save your Mingle Passport'}</strong>
          <div className="small muted">
            {n > 0 ? `${n === 1 ? 'Their business card' : 'Their business cards'}, plus your avatar, ready for your next event on any computer.` : 'Your avatar and card, ready for your next event on any computer. Cards people hand you are kept too.'}
          </div>
        </div>
      </div>
      {n > 0 && (
        <div className="met-faces" aria-label="People who gave you their card">
          {people!.slice(0, 8).map((p) => (
            <span key={p.id} className="met-face" style={{ background: p.color ?? '#6b7280' }} title={p.name}>
              {p.name.slice(0, 1).toUpperCase()}
            </span>
          ))}
          {n > 8 && <span className="met-face more">+{n - 8}</span>}
        </div>
      )}
      {state === 'sent' ? (
        <div className="notice">
          Check your inbox: we've sent <strong>{email}</strong> a link. Click it on any device and your Passport is saved. No password needed.
          {site && !site.emailEnabled && <div className="small muted">This server isn't sending email yet, so the link is in the server log (<code>./mingle logs</code>).</div>}
        </div>
      ) : (
        <>
          {error && <div className="error">{error}</div>}
          <div className="row" style={{ flexWrap: 'wrap' }}>
            <input aria-label="Your name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" maxLength={100} style={{ flex: '1 1 140px' }} />
            <input aria-label="Your email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" style={{ flex: '2 1 200px' }} />
            <button className="btn btn-primary" disabled={state === 'busy'}>{state === 'busy' ? 'Sending…' : 'Email me a link'}</button>
          </div>
        </>
      )}
    </form>
  );
}
