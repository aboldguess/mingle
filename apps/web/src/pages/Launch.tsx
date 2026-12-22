import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, pounds } from '../api';
import { Logo } from '../components/Logo';
import type { Step } from '../pulse';

interface LaunchData {
  days: number;
  bySource: Array<{ source: string; step: Step; count: number }>;
  feedback: Array<{ id: string; rating: number; comment: string; source: string | null; createdAt: string }>;
  ratings: Array<{ rating: number; count: number }>;
  totals: { signups: number; eventsHeld: number; attendees: number; unlockPence: number; subscribers: number; mediaHours: number };
}

const COLUMNS: Array<[Step, string]> = [['visit', 'Visits'], ['demo_enter', 'Played'], ['demo_quest', 'Did a challenge'], ['demo_done', 'Did all six'], ['share', 'Shared'], ['build', 'Opened the builder'], ['signup', 'Signed up'], ['event_created', 'Made an event']];
const FACES = ['', '😕', '🙂', '😍'];

/** For whoever runs this server: which posts bring people, how far they get, and what they say. */
export function LaunchPage() {
  const [days, setDays] = useState(7);
  const [data, setData] = useState<LaunchData | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    const load = () => api<LaunchData>(`/launch?days=${days}`).then((d) => live && setData(d), (e) => live && setError((e as Error).message));
    void load();
    const t = setInterval(load, 60_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [days]);
  if (!data) return <div className="auth-wrap"><div className={error ? 'card error' : 'muted'}>{error ?? 'Counting…'}</div></div>;

  const get = (source: string, step: Step) => data.bySource.find((r) => r.source === source && r.step === step)?.count ?? 0;
  const sources = [...new Set(data.bySource.map((r) => r.source))].sort((a, b) => get(b, 'visit') - get(a, 'visit') || get(b, 'demo_enter') - get(a, 'demo_enter'));
  const total = (step: Step) => sources.reduce((n, s) => n + get(s, step), 0);
  const rated = data.ratings.reduce((n, r) => n + r.count, 0);
  const loved = data.ratings.find((r) => r.rating === 3)?.count ?? 0;
  const { totals } = data;
  const row = (name: string, f: (s: Step) => number) => {
    const visits = f('visit');
    return (
      <tr key={name}>
        <th scope="row">{name}</th>
        {COLUMNS.map(([step]) => (
          <td key={step}>{f(step).toLocaleString()}{step !== 'visit' && visits > 0 && f(step) > 0 && <small> {Math.round((f(step) / visits) * 100)}%</small>}</td>
        ))}
      </tr>
    );
  };

  return (
    <main className="report">
      <header className="report-head">
        <Logo />
        <div className="row">
          <Link className="btn btn-sm" to="/app">Events</Link>
          <select aria-label="Period" value={days} onChange={(e) => setDays(Number(e.target.value))}>
            {[1, 7, 30, 90].map((d) => <option key={d} value={d}>{d === 1 ? 'Today' : `Last ${d} days`}</option>)}
          </select>
        </div>
      </header>
      <h1>How the launch is going</h1>
      <dl className="report-tiles">
        <div><dt>New accounts</dt><dd>{totals.signups}</dd></div>
        <div><dt>Events held</dt><dd>{totals.eventsHeld}<small>{totals.attendees} people</small></dd></div>
        <div><dt>Liked the demo</dt><dd>{rated ? `${Math.round((loved / rated) * 100)}%` : 'No ratings'}{rated > 0 && <small>of {rated}</small>}</dd></div>
        <div><dt>Paying organisers</dt><dd>{totals.subscribers}<small>{pounds(totals.unlockPence)} in unlocks</small></dd></div>
        <div><dt>Video used</dt><dd>{totals.mediaHours} h<small>what events cost to run</small></dd></div>
      </dl>
      <section className="card">
        <h2>Where people come from, and how far they get</h2>
        <p className="muted small">Put <code>?ref=name</code> on the end of a link to give a post its own row, like <code>{window.location.origin}/play?ref=playmygame</code>. Percentages are of visits.</p>
        {sources.length === 0 ? <p>No visits counted in this period.</p> : (
          <div className="table-scroll">
            <table className="launch-table">
              <thead><tr><th>Source</th>{COLUMNS.map(([s, label]) => <th key={s}>{label}</th>)}</tr></thead>
              <tbody>{sources.map((s) => row(s, (step) => get(s, step)))}</tbody>
              {sources.length > 1 && <tfoot>{row('Everyone', total)}</tfoot>}
            </table>
          </div>
        )}
      </section>
      <section className="card">
        <h2>What people say about the demo</h2>
        {data.feedback.length === 0 ? <p className="muted">No comments yet.</p> : (
          <ul className="report-quotes">
            {data.feedback.map((f) => <li key={f.id}>{FACES[f.rating]} {f.comment} <span className="muted small">{f.source ?? 'direct'}, {new Date(f.createdAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</span></li>)}
          </ul>
        )}
      </section>
    </main>
  );
}
