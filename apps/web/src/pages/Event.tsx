import { useEffect, useState, type FormEvent } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { EventUnlocks } from '../components/EventUnlocks';
import { Logo } from '../components/Logo';
import { useSession } from '../session';
import { EventFiles } from '../components/EventFiles';

export interface PublicEvent {
  code: string;
  title: string;
  description: string | null;
  orgName: string;
  hostName: string | null;
  scheduledStart: string | null;
  durationMinutes: number;
  timeZone: string;
  status: 'scheduled' | 'live' | 'ended' | 'cancelled';
  coverUrl: string | null;
  capacity: number | null;
  registered: number;
  spotsLeft: number | null;
  registrationOpen: boolean;
  questions: string[];
  guestsAllowed: boolean;
  youAreRegistered: boolean;
  isHost: boolean;
}

const registeredKey = (code: string) => `mingle.registered.${code}`;
function rememberRegistered(code: string) {
  try {
    localStorage.setItem(registeredKey(code), '1');
  } catch {
    /* ignore */
  }
}
function wasRegistered(code: string) {
  try {
    return localStorage.getItem(registeredKey(code)) === '1';
  } catch {
    return false;
  }
}

function useNow(ms = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

/** "in 3 days", "in 2h 14m", "in 4m 09s". */
export function countdown(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d >= 2) return `in ${d} days`;
  if (d === 1) return `in 1 day ${h}h`;
  if (h > 0) return `in ${h}h ${String(m).padStart(2, '0')}m`;
  return `in ${m}m ${String(s % 60).padStart(2, '0')}s`;
}

/** A cover for events without an uploaded image: the venue's colours, seeded by the code. */
function generatedCover(code: string) {
  let h = 0;
  for (const ch of code) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const hues = [330, 200, 40, 150, 265, 15, 185];
  const a = hues[h % hues.length]!;
  const b = hues[(h >> 3) % hues.length]!;
  return `radial-gradient(circle at 20% 20%, hsl(${a} 85% 62% / 0.9), transparent 55%), radial-gradient(circle at 85% 75%, hsl(${b} 80% 55% / 0.85), transparent 50%), linear-gradient(135deg, #191226, #0f1b2d)`;
}

/** The public page for an event: what, when, who's hosting, and a register button. */
export function EventPage() {
  const { code = '' } = useParams();
  const [searchParams] = useSearchParams();
  const unlockParam = searchParams.get('unlock');
  const { me, loading } = useSession();
  const [ev, setEv] = useState<PublicEvent | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({ name: '', email: '', answers: ['', '', ''] });
  const [state, setState] = useState<'idle' | 'busy' | 'done'>(() => (wasRegistered(code) ? 'done' : 'idle'));
  const [formError, setFormError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const now = useNow();

  useEffect(() => {
    if (loading) return;
    api<{ event: PublicEvent }>(`/events/${code}`)
      .then((r) => {
        setEv(r.event);
        if (r.event.youAreRegistered) setState('done');
        document.title = `${r.event.title} · Mingle`;
      })
      .catch((e) => setError((e as Error).message));
    return () => {
      document.title = 'Mingle';
    };
  }, [code, loading, me?.user.id]);

  useEffect(() => {
    if (me) setForm((f) => ({ ...f, name: f.name || me.user.name, email: f.email || me.user.email }));
  }, [me]);

  if (error) {
    return (
      <div className="auth-wrap">
        <div className="card auth-card stack">
          <Logo />
          <h1>Event not found</h1>
          <p className="muted">Check the link you were sent. {error}</p>
        </div>
      </div>
    );
  }
  if (!ev) return <div className="auth-wrap muted">Loading…</div>;

  const start = ev.scheduledStart ? new Date(ev.scheduledStart) : null;
  const end = start ? new Date(start.getTime() + ev.durationMinutes * 60000) : null;
  const viewerTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const fmtDate = (d: Date, tz?: string) => d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: tz });
  const fmtTime = (d: Date, tz?: string) => d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', timeZone: tz });
  const tzName = (d: Date, tz: string) => new Intl.DateTimeFormat(undefined, { timeZone: tz, timeZoneName: 'short' }).formatToParts(d).find((p) => p.type === 'timeZoneName')?.value ?? tz;
  const sameTz = start ? tzName(start, viewerTz) === tzName(start, ev.timeZone) : true;
  const msToStart = start ? start.getTime() - now : 0;
  const doorsOpen = ev.status === 'live' || (start !== null && msToStart < 15 * 60000 && end !== null && end.getTime() > now);
  const over = ev.status === 'ended' || (end !== null && end.getTime() < now && ev.status !== 'live');
  const full = ev.spotsLeft === 0 && state !== 'done';

  const register = async (e: FormEvent) => {
    e.preventDefault();
    setState('busy');
    setFormError(null);
    try {
      const r = await api<{ registered: number }>(`/events/${code}/register`, { body: { name: form.name, email: form.email, answers: form.answers.slice(0, ev.questions.length) } });
      rememberRegistered(code);
      setEv({ ...ev, registered: r.registered, spotsLeft: ev.capacity === null ? null : Math.max(0, ev.capacity - r.registered) });
      setState('done');
    } catch (err) {
      setFormError((err as Error).message);
      setState('idle');
    }
  };

  const share = async () => {
    await navigator.clipboard.writeText(window.location.href);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="event-page">
      <header className="event-hero" style={{ backgroundImage: ev.coverUrl ? `linear-gradient(180deg, rgb(0 0 0 / 0.15), rgb(0 0 0 / 0.7)), url(${ev.coverUrl})` : generatedCover(ev.code) }}>
        <div className="event-hero-top">
          <Logo to={me ? '/app' : '/'} />
          {ev.isHost && <Link className="btn btn-sm" to="/app">Manage event</Link>}
        </div>
        <div className="event-hero-body">
          <div className="event-org">{ev.orgName}</div>
          <h1 className="event-title">{ev.title}</h1>
          <div className="event-when">
            {ev.status === 'cancelled' ? (
              <span className="badge">Cancelled</span>
            ) : ev.status === 'live' ? (
              <span className="badge badge-live pulse">● Live now</span>
            ) : over ? (
              <span className="badge">This event has ended</span>
            ) : start ? (
              <span className="event-countdown">Starts {countdown(msToStart)}</span>
            ) : null}
          </div>
        </div>
      </header>

      <div className="event-body">
        <section className="event-main stack">
          {start && (
            <div className="event-facts">
              <div className="event-fact">
                <span aria-hidden>📅</span>
                <div>
                  <strong>{fmtDate(start)}</strong>
                  <div className="small muted">
                    {fmtTime(start)} to {fmtTime(end!)} your time
                    {!sameTz && ` · ${fmtTime(start, ev.timeZone)} ${tzName(start, ev.timeZone)} for the organiser`}
                  </div>
                </div>
              </div>
              <div className="event-fact">
                <span aria-hidden>🏛️</span>
                <div>
                  <strong>In the Mingle venue</strong>
                  <div className="small muted">In your browser: walk around as your avatar, with your webcam on its telly.</div>
                </div>
              </div>
              {ev.hostName && (
                <div className="event-fact">
                  <span aria-hidden>🎙️</span>
                  <div>
                    <strong>Hosted by {ev.hostName}</strong>
                    <div className="small muted">{ev.orgName}</div>
                  </div>
                </div>
              )}
            </div>
          )}
          {ev.isHost && <EventUnlocks code={ev.code} justPaid={unlockParam === 'success'} />}
          {ev.description && <div className="event-description">{ev.description}</div>}
          <div className="row">
            <a className="btn btn-sm" href={`/api/events/${ev.code}/calendar.ics`}>Add to calendar</a>
            <button className="btn btn-sm" onClick={share}>{copied ? 'Link copied!' : 'Share event'}</button>
            <Link className="btn btn-sm" to="/play">Try the venue first</Link>
          </div>
          <EventFiles code={ev.code} status={over ? 'ended' : ev.status} signedIn={Boolean(me)} />
        </section>

        <aside className="event-side card stack">
          {doorsOpen && ev.status !== 'cancelled' ? (
            <>
              <h2 style={{ margin: 0 }}>The doors are open</h2>
              <p className="muted small" style={{ margin: 0 }}>Set up your avatar and camera, then walk in.</p>
              <Link className="btn btn-primary btn-lg" to={`/m/${ev.code}`}>Enter the venue</Link>
            </>
          ) : state === 'done' ? (
            <>
              <div className="registered-tick" aria-hidden>✓</div>
              <h2 style={{ margin: 0 }}>You’re registered</h2>
              <p className="muted small" style={{ margin: 0 }}>We’ve emailed you a calendar invite. Come back to this page when it starts, or use the link in the email.</p>
              <a className="btn" href={`/api/events/${ev.code}/calendar.ics`}>Add to calendar</a>
              <Link className="small" to="/passport">Get your avatar ready</Link>
            </>
          ) : over || ev.status === 'cancelled' ? (
            <p className="muted" style={{ margin: 0 }}>Registration has closed.</p>
          ) : !ev.registrationOpen ? (
            <p className="muted" style={{ margin: 0 }}>Registration isn’t open. The organiser will share the link to walk in.</p>
          ) : full ? (
            <>
              <h2 style={{ margin: 0 }}>Fully booked</h2>
              <p className="muted small" style={{ margin: 0 }}>All {ev.capacity} places have gone.</p>
            </>
          ) : (
            <form className="stack" onSubmit={register}>
              <h2 style={{ margin: 0 }}>Register</h2>
              {ev.spotsLeft !== null && <div className={`spots ${ev.spotsLeft <= 10 ? 'spots-low' : ''}`}>{ev.spotsLeft} of {ev.capacity} places left</div>}
              {formError && <div className="error">{formError}</div>}
              <label>Your name<input required maxLength={100} autoComplete="name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
              <label>Email<input required type="email" autoComplete="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></label>
              {ev.questions.map((q, i) => (
                <label key={i}>
                  {q}
                  <input maxLength={500} value={form.answers[i]} onChange={(e) => setForm({ ...form, answers: form.answers.map((a, j) => (j === i ? e.target.value : a)) })} />
                </label>
              ))}
              <button className="btn btn-primary btn-lg" disabled={state === 'busy'}>{state === 'busy' ? 'Registering…' : 'Register, it’s free'}</button>
              <p className="small muted" style={{ margin: 0 }}>
                We share your name, email and answers with {ev.orgName}. See the <Link to="/privacy">privacy notice</Link>.
              </p>
            </form>
          )}
          {ev.registered > 0 && <div className="small muted">{ev.registered} {ev.registered === 1 ? 'person has' : 'people have'} registered</div>}
        </aside>
      </div>
    </div>
  );
}
