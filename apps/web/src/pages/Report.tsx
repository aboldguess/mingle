import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api';
import { Logo } from '../components/Logo';
import { type PlanVenue, paintFloorPlan } from '../world/floorplan';
import { getVenueDef } from '../world/venues';
import { compileBlueprint, parseBlueprint } from '../world/venues/blueprint';
import type { VenueDef } from '../world/venues/types';
import { venueZones } from '../world/venues/zones';

interface ReportData {
  event: { code: string; title: string; orgId: string; orgName: string; status: string; scheduledStart: string | null; timeZone: string | null; venueId: string };
  venue: unknown;
  level: 'headline' | 'basic' | 'full';
  report: {
    attendees: number;
    registered: number;
    minutes: number;
    conversations: number;
    metEach: number;
    conversationsPerHour: number;
    ratings: { yes: number; ok: number; no: number };
    cards: number;
    peak: number | null;
    curve: Array<{ at: string; people: number }> | null;
    talk: { people: number; averageMinutes: number } | null;
    matches: { shown: number; followed: number } | null;
    reactions: number | null;
    confetti: number | null;
    comments: string[] | null;
    heat: Array<[number, number, number]> | null;
    network: { minutes: number[]; links: Array<[number, number, number]> } | null;
  };
}

const time = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const n1 = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: 1 });

/** What the organiser gets after an event: did people meet, did they stay, and where did it happen. */
export function ReportPage() {
  const { code = '' } = useParams();
  const [data, setData] = useState<ReportData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    const load = () => api<ReportData>(`/meetings/${code}/report`).then((d) => live && (setData(d), setError(null)), (e) => live && setError((e as Error).message));
    void load();
    // During the event the numbers keep moving.
    const t = setInterval(() => document.visibilityState === 'visible' && void load(), 30_000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [code]);

  if (!data) return <div className="auth-wrap"><div className={error ? 'card error' : 'muted'}>{error ?? 'Adding it all up…'}</div></div>;
  const { event, report: r, level } = data;
  const when = r.curve?.[0]?.at ?? event.scheduledStart;

  return (
    <main className="report">
      <header className="report-head">
        <Logo />
        <div className="row no-print">
          <Link className="btn btn-sm" to={`/app/${event.orgId}`}>Events</Link>
          {level === 'full' && <button className="btn btn-sm" onClick={() => downloadCsv(data)}>Download spreadsheet</button>}
          <button className="btn btn-sm btn-primary" onClick={() => window.print()}>Print or save as PDF</button>
        </div>
      </header>
      <div>
        <h1>{event.title}</h1>
        <p className="muted" style={{ margin: 0 }}>
          {event.orgName}
          {when ? ` · ${day(when)}` : ''}
          {event.status === 'live' ? ' · Live now, updating every 30 seconds' : ''}
        </p>
      </div>

      {r.attendees === 0 ? (
        <div className="card">Nobody has been in yet. The report fills in as people arrive.</div>
      ) : (
        <>
          <section className="report-top">
            <div className="report-hero">
              <div className="report-hero-n">{r.conversations.toLocaleString()}</div>
              <div>
                <strong>{r.conversations === 1 ? 'conversation' : 'conversations'} of a minute or more</strong>
                <div className="muted small">Each person had one with {n1(r.metEach)} {r.metEach === 1 ? 'other' : 'others'} on average.</div>
              </div>
            </div>
            <dl className="report-tiles">
              <Tile label="People came" value={r.attendees.toLocaleString()} note={r.registered ? `${r.registered} registered` : undefined} />
              <Tile label="Average stay" value={`${r.minutes} min`} />
              <Tile label="Cards swapped" value={r.cards.toLocaleString()} />
              {r.peak !== null && <Tile label="Most at once" value={r.peak.toLocaleString()} />}
              {r.talk && r.talk.people > 0 && <Tile label="Watched a talk" value={r.talk.people.toLocaleString()} note={`${r.talk.averageMinutes} min each`} />}
              {r.matches && r.matches.shown > 0 && <Tile label="Introductions taken up" value={`${Math.round((r.matches.followed / r.matches.shown) * 100)}%`} note={`${r.matches.followed} of ${r.matches.shown}`} />}
            </dl>
          </section>

          {r.curve && r.curve.length > 1 && (
            <section className="card">
              <h2>Who stayed</h2>
              <p className="muted small">People in the venue, every five minutes.</p>
              <Curve points={r.curve} />
            </section>
          )}

          <Ratings ratings={r.ratings} comments={r.comments} />

          {level === 'full' && (
            <div className="report-pair">
              {r.heat && r.heat.length > 0 && (
                <section className="card">
                  <h2>Where people gathered</h2>
                  <p className="muted small">Brighter squares held more people for longer.</p>
                  <Heat heat={r.heat} def={venueOf(data)} />
                </section>
              )}
              {r.network && r.network.links.length > 0 && (
                <section className="card">
                  <h2>How the room mixed</h2>
                  <p className="muted small">Each dot is a person, each line a conversation of a minute or more. Names are left out on purpose.</p>
                  <Network data={r.network} />
                </section>
              )}
            </div>
          )}

          {level !== 'full' && (
            <p className="muted small no-print">
              {level === 'headline' ? 'These are the headline numbers. Host adds attendance through the event, talks and comments; Pro or an Event Pass adds the heat map, the who-met-whom picture and a spreadsheet.' : 'Pro or an Event Pass adds the heat map, the who-met-whom picture and a spreadsheet, including for this event.'}{' '}
              <Link to={`/app/${event.orgId}/billing`}>See plans</Link>
            </p>
          )}
        </>
      )}
    </main>
  );
}

function Tile({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value}{note && <small>{note}</small>}</dd>
    </div>
  );
}

/** Clean gridline steps: 1, 2 or 5 times a power of ten. */
export function ticks(max: number): number[] {
  const raw = Math.max(1, max) / 4;
  const p = 10 ** Math.floor(Math.log10(raw));
  const step = Math.max(1, [1, 2, 5, 10].map((k) => k * p).find((s) => s >= raw)!);
  const out = [];
  for (let v = 0; v < max + step; v += step) out.push(v);
  return out;
}

function Curve({ points }: { points: Array<{ at: string; people: number }> }) {
  const [at, setAt] = useState<number | null>(null);
  // Drawn at the size it's shown, so the labels stay readable on a phone.
  const [W] = useState(() => Math.max(300, Math.min(860, window.innerWidth - 74)));
  const H = 240;
  const L = 38;
  const B = 26;
  const ys = ticks(Math.max(...points.map((p) => p.people)));
  const top = ys.at(-1)!;
  const x = (i: number) => L + (i / (points.length - 1)) * (W - L - 12);
  const y = (v: number) => 10 + (1 - v / top) * (H - B - 10);
  const line = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(p.people).toFixed(1)}`).join('');
  const every = Math.max(1, Math.ceil(points.length / Math.max(2, Math.floor(W / 110))));
  const hit = at === null ? null : points[at]!;
  const move = (e: React.PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - box.left) / box.width) * W;
    setAt(Math.max(0, Math.min(points.length - 1, Math.round(((px - L) / (W - L - 12)) * (points.length - 1)))));
  };
  return (
    <div className="viz">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`People in the venue over time, peaking at ${Math.max(...points.map((p) => p.people))}`} onPointerMove={move} onPointerLeave={() => setAt(null)}>
        {ys.map((v) => (
          <g key={v}>
            <line x1={L} x2={W - 12} y1={y(v)} y2={y(v)} className="viz-grid" />
            <text x={L - 8} y={y(v) + 4} textAnchor="end">{v}</text>
          </g>
        ))}
        {points.map((p, i) => i % every === 0 && <text key={p.at} x={x(i)} y={H - 6} textAnchor={i === 0 ? 'start' : 'middle'}>{time(p.at)}</text>)}
        <path d={`${line}L${x(points.length - 1)} ${y(0)}L${x(0)} ${y(0)}Z`} className="viz-area" />
        <path d={line} className="viz-line" />
        {hit && (
          <>
            <line x1={x(at!)} x2={x(at!)} y1={10} y2={y(0)} className="viz-cross" />
            <circle cx={x(at!)} cy={y(hit.people)} r={5} className="viz-dot" />
          </>
        )}
      </svg>
      <div className="viz-tip" aria-live="polite">{hit ? `${time(hit.at)}: ${hit.people} ${hit.people === 1 ? 'person' : 'people'}` : ' '}</div>
      <details className="no-print">
        <summary>As a table</summary>
        <table><thead><tr><th>Time</th><th>People</th></tr></thead><tbody>{points.map((p) => <tr key={p.at}><td>{time(p.at)}</td><td>{p.people}</td></tr>)}</tbody></table>
      </details>
    </div>
  );
}

function Ratings({ ratings, comments }: { ratings: ReportData['report']['ratings']; comments: string[] | null }) {
  const total = ratings.yes + ratings.ok + ratings.no;
  if (!total) return null;
  return (
    <section className="card">
      <h2>Was it worth their time?</h2>
      <p style={{ margin: '0 0 0.5rem' }}>
        <strong>{Math.round((ratings.yes / total) * 100)}% said yes.</strong>{' '}
        <span className="muted">Of {total} {total === 1 ? 'answer' : 'answers'}: 😍 {ratings.yes} yes, 🙂 {ratings.ok} sort of, 😕 {ratings.no} no.</span>
      </p>
      {comments && comments.length > 0 && <ul className="report-quotes">{comments.map((c, i) => <li key={i}>{c}</li>)}</ul>}
    </section>
  );
}

function venueOf(data: ReportData): VenueDef {
  if (data.venue) {
    const parsed = parseBlueprint(data.venue);
    if (parsed.ok) return compileBlueprint(parsed.blueprint, { id: data.event.venueId });
  }
  return getVenueDef(data.event.venueId);
}

function Heat({ heat, def }: { heat: Array<[number, number, number]>; def: VenueDef }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const zones = useMemo(() => venueZones(def), [def]);
  useEffect(() => {
    const canvas = ref.current!;
    const ctx = canvas.getContext('2d')!;
    const { plan } = zones;
    const w = 900;
    const h = Math.round(Math.min(1100, (w * (plan.maxZ - plan.minZ)) / (plan.maxX - plan.minX)));
    canvas.width = w;
    canvas.height = h;
    ctx.fillStyle = '#20242d';
    ctx.fillRect(0, 0, w, h);
    const hall = def.rooms.find((r) => r.stage)!;
    const venue: PlanVenue = { plan, boxes: [], rooms: def.rooms, stage: { rect: hall.stage!.rect }, booths: [] };
    const { X, Y, s } = paintFloorPlan(ctx, venue, { x: 10, y: 10, w: w - 20, h: h - 20 }, { room: '#2f3644', hall: '#292f3b', line: '#4b5466', wall: '#3c4455' });
    // One hue, dark to light. Square root, so one popular corner doesn't hide the rest.
    const max = Math.max(...heat.map((c) => c[2]));
    ctx.globalCompositeOperation = 'lighter';
    for (const [x, z, sec] of heat) {
      const v = Math.sqrt(sec / max);
      const cx = X(x + 0.5);
      const cy = Y(z + 0.5);
      const rad = s * 1.5;
      const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, rad);
      g.addColorStop(0, `rgba(255, 176, 60, ${0.12 + v * 0.7})`);
      g.addColorStop(1, 'rgba(255, 176, 60, 0)');
      ctx.fillStyle = g;
      ctx.fillRect(cx - rad, cy - rad, rad * 2, rad * 2);
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = '#dfe4ee';
    ctx.font = '600 20px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    for (const r of def.rooms) {
      const label = r.label.replace(/ · private$/, '');
      const width = (r.rect.maxX - r.rect.minX) * s;
      if (ctx.measureText(label).width < width - 12) ctx.fillText(label, X((r.rect.minX + r.rect.maxX) / 2), Y(r.rect.minZ) + 26);
    }
  }, [heat, def, zones]);
  return <canvas ref={ref} className="report-canvas" role="img" aria-label="Heat map of the venue's floor" />;
}

/** Most people a picture of the room can hold and still be read. */
const MAX_DOTS = 160;

/** A small force layout: lines pull, dots push. Same event, same picture. */
export function layout(count: number, links: Array<[number, number, number]>): Array<[number, number]> {
  const pos = Array.from({ length: count }, (_, i): [number, number] => {
    const a = i * 2.39996;
    const r = 0.5 * Math.sqrt((i + 0.5) / Math.max(1, count));
    return [Math.cos(a) * r, Math.sin(a) * r];
  });
  const k = 0.75 / Math.sqrt(Math.max(1, count));
  for (let step = 0; step < 220; step++) {
    const cool = 0.06 * (1 - step / 220);
    const move = pos.map(([x, y]): [number, number] => [-x * 0.6, -y * 0.6]);
    for (let i = 0; i < count; i++)
      for (let j = i + 1; j < count; j++) {
        const dx = pos[i]![0] - pos[j]![0];
        const dy = pos[i]![1] - pos[j]![1];
        const d2 = Math.max(1e-4, dx * dx + dy * dy);
        const f = (k * k) / d2;
        move[i]![0] += dx * f; move[i]![1] += dy * f;
        move[j]![0] -= dx * f; move[j]![1] -= dy * f;
      }
    for (const [i, j] of links) {
      const dx = pos[i]![0] - pos[j]![0];
      const dy = pos[i]![1] - pos[j]![1];
      const f = Math.hypot(dx, dy) / k;
      move[i]![0] -= dx * f; move[i]![1] -= dy * f;
      move[j]![0] += dx * f; move[j]![1] += dy * f;
    }
    pos.forEach((p, i) => {
      const [mx, my] = move[i]!;
      const m = Math.hypot(mx, my) || 1;
      p[0] += (mx / m) * Math.min(m, cool);
      p[1] += (my / m) * Math.min(m, cool);
    });
  }
  const reach = Math.max(0.001, ...pos.map(([x, y]) => Math.max(Math.abs(x), Math.abs(y))));
  return pos.map(([x, y]) => [x / reach, y / reach]);
}

function Network({ data }: { data: NonNullable<ReportData['report']['network']> }) {
  const [over, setOver] = useState<number | null>(null);
  const { dots, links, alone, hidden } = useMemo(() => {
    const degree = data.minutes.map(() => 0);
    for (const [i, j] of data.links) {
      degree[i]!++;
      degree[j]!++;
    }
    const order = degree.map((d, i) => ({ d, i })).filter((x) => x.d > 0).sort((a, b) => b.d - a.d);
    const kept = order.slice(0, MAX_DOTS);
    const slot = new Map(kept.map((x, s) => [x.i, s]));
    const ls = data.links.filter(([i, j]) => slot.has(i) && slot.has(j)).map(([i, j, s]): [number, number, number] => [slot.get(i)!, slot.get(j)!, s]);
    const at = layout(kept.length, ls);
    return { dots: kept.map((x, s) => ({ x: 250 + at[s]![0] * 225, y: 210 + at[s]![1] * 188, d: x.d, minutes: data.minutes[x.i]! })), links: ls, alone: degree.filter((d) => d === 0).length, hidden: order.length - kept.length };
  }, [data]);
  const longest = Math.max(1, ...links.map((l) => l[2]));
  const hit = over === null ? null : dots[over]!;
  return (
    <div className="viz">
      <svg viewBox="0 0 500 420" role="img" aria-label={`${links.length} conversations between ${dots.length} people`}>
        {links.map(([i, j, s], k) => <line key={k} x1={dots[i]!.x} y1={dots[i]!.y} x2={dots[j]!.x} y2={dots[j]!.y} className={`viz-link ${over === i || over === j ? 'on' : ''}`} strokeWidth={1 + 3 * Math.sqrt(s / longest)} />)}
        {dots.map((p, i) => (
          <circle key={i} cx={p.x} cy={p.y} r={Math.min(13, 4 + p.d * 0.9)} className="viz-dot" tabIndex={0} aria-label={`Someone who talked to ${p.d}`} onPointerEnter={() => setOver(i)} onPointerLeave={() => setOver(null)} onFocus={() => setOver(i)} onBlur={() => setOver(null)} />
        ))}
      </svg>
      <div className="viz-tip" aria-live="polite">{hit ? `Talked to ${hit.d} ${hit.d === 1 ? 'person' : 'people'}, stayed ${hit.minutes} min` : `${alone ? `${alone} ${alone === 1 ? 'person' : 'people'} didn’t get into a longer conversation. ` : ''}${hidden > 0 ? `The ${hidden} least connected are left out of the picture.` : ''}` || ' '}</div>
    </div>
  );
}

/** Spreadsheet programs run cells that start with these as formulas. */
const cell = (v: string | number) => {
  const s = String(v);
  const safe = typeof v === 'string' && /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

export function reportCsv({ event, report: r }: Pick<ReportData, 'event' | 'report'>): string {
  const rows: Array<Array<string | number>> = [
    ['Event', event.title],
    ['People came', r.attendees],
    ['Registered', r.registered],
    ['Average stay (minutes)', r.minutes],
    ['Conversations of a minute or more', r.conversations],
    ['People met, each', r.metEach],
    ['Cards swapped', r.cards],
    ['Most at once', r.peak ?? ''],
    ['Watched a talk', r.talk?.people ?? ''],
    ['Introductions suggested', r.matches?.shown ?? ''],
    ['Introductions taken up', r.matches?.followed ?? ''],
    ['Rated yes', r.ratings.yes],
    ['Rated sort of', r.ratings.ok],
    ['Rated no', r.ratings.no],
    [],
    ['Time', 'People in the venue'],
    ...(r.curve ?? []).map((p) => [p.at, p.people]),
    [],
    ['Comments'],
    ...(r.comments ?? []).map((c) => [c]),
  ];
  return rows.map((row) => row.map(cell).join(',')).join('\r\n');
}

function downloadCsv(data: ReportData) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['\ufeff', reportCsv(data)], { type: 'text/csv' }));
  a.download = `${data.event.title.replace(/[^a-z0-9]+/gi, '-').toLowerCase() || 'event'}-report.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
