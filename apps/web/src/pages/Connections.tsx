import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { SavePassport } from '../components/SavePassport';
import { TellyBadge } from '../components/TellyBadge';
import { TopBar } from '../components/TopBar';
import { linkedInSent } from '../linkedin';
import { LinkedInButton } from '../world/panels';
import { useSession } from '../session';

export interface Connection {
  id: string;
  name: string;
  tag: string;
  goal: string;
  contact: string;
  pronouns: string;
  /** Their LinkedIn profile, if they put it on the card they handed you. */
  linkedin?: string;
  color: string | null;
  look: { tv?: string; casing?: string; prop?: string } | null;
  swapped: boolean;
  note: string;
  lastMet: string;
  events: Array<{ code: string; title: string; orgName: string; at: string }>;
}

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

function ContactLink({ value }: { value: string }) {
  if (/^https?:\/\/\S+$/i.test(value)) {
    return (
      <a href={value} target="_blank" rel="noreferrer noopener">
        {value.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '')}
      </a>
    );
  }
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return <a href={`mailto:${value}`}>{value}</a>;
  return <span>{value}</span>;
}

function download(name: string, type: string, body: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([body], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export function toVcf(cs: Connection[]): string {
  const esc = (v: string) => v.replace(/[\\,;]/g, (m) => `\\${m}`).replace(/\n/g, ' ');
  return cs
    .map((c) => {
      const email = /@/.test(c.contact) && !/\s/.test(c.contact) && !/^https?:/i.test(c.contact) ? `EMAIL:${esc(c.contact)}\n` : '';
      const li = c.linkedin ? `URL;TYPE=LinkedIn:${esc(c.linkedin)}\n` : '';
      const url = /^https?:\/\//i.test(c.contact) && c.contact !== c.linkedin ? `URL:${esc(c.contact)}\n` : '';
      const met = c.events.map((e) => `${e.title} (${day(e.at)})`).join(', ');
      const note = [`Met at ${met} on Mingle`, c.tag && `Ask them about ${c.tag}`, c.goal && `Here to ${c.goal}`, c.note].filter(Boolean).join('. ');
      return `BEGIN:VCARD\nVERSION:3.0\nFN:${esc(c.name)}\n${email}${li}${url}NOTE:${esc(note)}\nEND:VCARD`;
    })
    .join('\n');
}

export function toCsv(cs: Connection[]): string {
  const q = (v: string) => `"${v.replace(/"/g, '""')}"`;
  return [
    'Name,Pronouns,Contact,LinkedIn,Ask me about,Here to,Met at,Last met,Swapped,Note',
    ...cs.map((c) => [c.name, c.pronouns, c.contact, c.linkedin ?? '', c.tag, c.goal, c.events.map((e) => e.title).join('; '), c.lastMet, c.swapped ? 'yes' : 'no', c.note].map((v) => q(String(v))).join(',')),
  ].join('\n');
}

/** The connections book: everyone who handed you their card, at every event. */
export function ConnectionsPage() {
  const { me, loading } = useSession();
  const [list, setList] = useState<Connection[] | null>(null);
  const [query, setQuery] = useState('');
  const [onlyLinkedIn, setOnlyLinkedIn] = useState(false);
  const [sentRev, setSentRev] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    api<{ connections: Connection[] }>('/connections')
      .then((r) => setList(r.connections))
      .catch((e) => setError((e as Error).message));
  }, []);
  useEffect(() => {
    if (!loading) load();
  }, [load, loading, me?.user.id]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!list) return [];
    const base = onlyLinkedIn ? list.filter((c) => c.linkedin && !linkedInSent().has(c.id)) : list;
    if (!q) return base;
    return base.filter((c) => [c.name, c.tag, c.goal, c.contact, c.note, ...c.events.map((e) => e.title)].some((v) => v.toLowerCase().includes(q)));
    // sentRev: re-filter after you open someone on LinkedIn.
  }, [list, query, onlyLinkedIn, sentRev]);
  const onLinkedIn = list?.filter((c) => c.linkedin) ?? [];
  const toConnect = onLinkedIn.filter((c) => !linkedInSent().has(c.id)).length;

  const eventsCount = new Set(list?.flatMap((c) => c.events.map((e) => e.code)) ?? []).size;

  const saveNote = async (c: Connection, note: string) => {
    if (note === c.note) return;
    await api(`/connections/${c.id}/note`, { method: 'PUT', body: { note } });
    setList((l) => l?.map((x) => (x.id === c.id ? { ...x, note } : x)) ?? null);
  };
  const forget = async (c: Connection) => {
    if (!confirm(`Remove ${c.name} from your connections? Their card and your note are deleted.`)) return;
    await api(`/connections/${c.id}`, { method: 'DELETE' });
    setList((l) => l?.filter((x) => x.id !== c.id) ?? null);
  };

  return (
    <div className="page">
      <TopBar />
      <main className="page-main stack">
        <div className="row spread">
          <div>
            <h1 style={{ marginBottom: '0.2rem' }}>People you met</h1>
            <p className="muted" style={{ margin: 0 }}>
              {list && list.length > 0
                ? `${list.length} ${list.length === 1 ? 'person' : 'people'} across ${eventsCount} ${eventsCount === 1 ? 'event' : 'events'}. Everyone here chose to hand you their card.`
                : 'Everyone who hands you their business card at an event lands here, with where you met.'}
            </p>
          </div>
          {list && list.length > 0 && (
            <div className="row">
              <button className="btn btn-sm" onClick={() => download('mingle-connections.vcf', 'text/vcard', toVcf(shown))}>Save to contacts</button>
              <button className="btn btn-sm" onClick={() => download('mingle-connections.csv', 'text/csv', toCsv(shown))}>Download CSV</button>
            </div>
          )}
        </div>
        {!loading && !me && (
          <div className="card">
            <SavePassport />
          </div>
        )}
        {error && <div className="error">{error}</div>}
        {onLinkedIn.length > 0 && (
          <div className="card li-followup">
            <span className="li-mark li-mark-lg" aria-hidden>in</span>
            <div style={{ flex: 1, minWidth: 200 }}>
              <strong>
                {toConnect > 0
                  ? `${toConnect} ${toConnect === 1 ? 'person' : 'people'} you met ${toConnect === 1 ? 'is' : 'are'} on LinkedIn and not connected yet`
                  : `You've opened everyone with a LinkedIn on their card. Nice follow-up!`}
              </strong>
              <div className="small muted">Connect on LinkedIn opens their profile with a short note on your clipboard. You press Connect there yourself: LinkedIn doesn't let apps send requests for you.</div>
            </div>
            {toConnect > 0 && (
              <label className="row small" style={{ gap: '0.35rem', flexWrap: 'nowrap' }}>
                <input type="checkbox" checked={onlyLinkedIn} onChange={(e) => setOnlyLinkedIn(e.target.checked)} /> Show only them
              </label>
            )}
          </div>
        )}
        {list && list.length > 3 && <input type="search" placeholder="Search by name, topic, event or note" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search connections" />}
        {list === null ? (
          <p className="muted">Loading…</p>
        ) : list.length === 0 ? (
          <div className="card empty-book">
            <div style={{ fontSize: '2.5rem' }} aria-hidden>🪪</div>
            <h2>No cards yet</h2>
            <p className="muted">At an event, walk up to someone and press <kbd>E</kbd> to give them your card. When they give you theirs, they appear here, and stay here.</p>
            <Link className="btn btn-primary" to="/play">Practise in the demo venue</Link>
          </div>
        ) : (
          <div className="book-grid">
            {shown.map((c) => (
              <article className="card book-card" key={c.id}>
                <div className="row" style={{ flexWrap: 'nowrap', alignItems: 'flex-start' }}>
                  <TellyBadge name={c.name} color={c.color} look={c.look} />
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div className="row" style={{ gap: '0.4rem' }}>
                      <strong className="book-name">{c.name}</strong>
                      {c.pronouns && <span className="small muted">{c.pronouns}</span>}
                      {c.swapped && <span className="badge badge-brand" title="You gave each other your cards">swapped</span>}
                    </div>
                    {c.tag && <div className="small">Ask me about <strong>{c.tag}</strong></div>}
                    {c.goal && <div className="small">Here to <strong>{c.goal}</strong></div>}
                    {c.contact && c.contact !== c.linkedin && <div className="small book-contact"><ContactLink value={c.contact} /></div>}
                  </div>
                </div>
                {c.linkedin && (
                  <div onClick={() => setTimeout(() => setSentRev((n) => n + 1), 0)}>
                    <LinkedInButton id={c.id} name={c.name} url={c.linkedin} eventTitle={c.events[0]?.title} />
                  </div>
                )}
                <div className="book-met small muted">
                  Met at {c.events.map((e, i) => (
                    <span key={e.code}>
                      {i > 0 && ', '}
                      <Link to={`/e/${e.code}`}>{e.title}</Link> ({day(e.at)})
                    </span>
                  ))}
                </div>
                {me ? (
                  <textarea className="book-note" rows={2} defaultValue={c.note} placeholder="Private note: what you talked about, what to follow up" onBlur={(e) => void saveNote(c, e.target.value)} aria-label={`Note about ${c.name}`} />
                ) : null}
                <div className="row spread">
                  <span className="small muted">Only you can see your notes.</span>
                  <button className="btn btn-sm btn-danger" onClick={() => void forget(c)}>Remove</button>
                </div>
              </article>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
