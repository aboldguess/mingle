import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { pulse, visitSource } from '../pulse';
import { PAR } from '../world/challenge';
import { clock, partyTitle, type Visit } from '../world/metrics';
import { drawPoster, tally } from '../world/poster';

/**
 * What you did, right after you leave: a scorecard that counts up like the end
 * of a level, a picture of it to share, and one question.
 */
export function Recap({ visit, onRate, children }: { visit: Visit; onRate: (rating: number, comment: string) => Promise<unknown>; children?: React.ReactNode }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [shown, setShown] = useState(0);
  const [note, setNote] = useState<string | null>(null);
  const rows = tally(visit);

  useEffect(() => {
    pulse('recap');
    drawPoster(canvasRef.current!, visit);
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      setShown(rows.length);
      return;
    }
    const t = setInterval(() => setShown((n) => (n >= rows.length ? (clearInterval(t), n) : n + 1)), 260);
    return () => clearInterval(t);
    // The visit is over: nothing here changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const link = `${window.location.origin}/play?ref=share`;
  const beatPar = visit.challenge?.seconds != null && visit.challenge.seconds <= PAR;
  const text =
    visit.challenge?.seconds != null
      ? `I worked the room in ${clock(visit.challenge.seconds)} and Mingle named me “${partyTitle(visit)}”. Beat that:`
      : `Mingle named me “${partyTitle(visit)}”. Walk in and get yours:`;

  const share = async () => {
    pulse('share');
    const blob = await new Promise<Blob | null>((r) => canvasRef.current!.toBlob(r, 'image/png'));
    if (!blob) return;
    const file = new File([blob], 'mingle-scorecard.png', { type: 'image/png' });
    if (navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file], text: `${text} ${link}` });
        return;
      } catch (e) {
        if ((e as Error).name === 'AbortError') return;
      }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = file.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    const copied = await navigator.clipboard?.writeText(`${text} ${link}`).then(() => true, () => false);
    setNote(copied ? 'Picture saved, and the words to go with it are on your clipboard.' : 'Picture saved.');
  };
  const copy = async () => {
    pulse('share');
    const ok = await navigator.clipboard?.writeText(`${text} ${link}`).then(() => true, () => false);
    setNote(ok ? 'Copied. Paste it anywhere.' : `Copy this: ${link}`);
  };

  return (
    <div className="recap">
      <div className="recap-head">
        <span className="recap-kicker">{visit.challenge && visit.challenge.done === visit.challenge.total ? 'Room worked' : 'You left the building'}</span>
        <h1>{partyTitle(visit)}</h1>
      </div>
      <dl className="recap-tally" aria-label="Your scorecard">
        {rows.map(([label, value], i) => (
          <div key={label} className={i < shown ? 'in' : ''}>
            <dt>{label}</dt>
            <dd>
              {value}
              {label === 'Time' && visit.challenge?.seconds != null && <small> {beatPar ? 'under' : 'over'} the {clock(PAR)} par</small>}
            </dd>
          </div>
        ))}
      </dl>
      {visit.longestChat && visit.mode === 'live' && <p className="muted" style={{ margin: 0 }}>Longest chat: {visit.longestChat.name}, {clock(visit.longestChat.seconds)}.</p>}
      <canvas ref={canvasRef} className="recap-poster" role="img" aria-label="Your scorecard as a picture, with the path you walked" />
      <div className="row">
        <button className="btn btn-primary" onClick={() => void share()}>Share your scorecard</button>
        <button className="btn" onClick={() => void copy()}>Copy link</button>
      </div>
      {note && <p className="small muted" role="status" style={{ margin: 0 }}>{note}</p>}
      <Rate question={visit.mode === 'solo' ? 'Was that fun?' : 'Was it worth your time?'} onRate={onRate} />
      {children}
    </div>
  );
}

/** Post a rating so it survives the page closing. */
export async function send(url: string, body: unknown, token?: string) {
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { 'x-mingle-token': token } : {}) }, body: JSON.stringify(body), keepalive: true });
  if (!res.ok) throw new Error('not sent');
}

/** One tap, then an optional line. */
export function Rate({ question, onRate }: { question: string; onRate: (rating: number, comment: string) => Promise<unknown> }) {
  const [rating, setRating] = useState<number | null>(null);
  const [comment, setComment] = useState('');
  const [state, setState] = useState<'ask' | 'rated' | 'sent' | 'failed'>('ask');
  // Tapped a face and wandered off without pressing Send: that still counts.
  const unsent = useRef<(() => void) | null>(null);
  unsent.current = rating !== null && state === 'rated' ? () => void onRate(rating, comment.trim()).catch(() => {}) : null;
  useEffect(() => {
    const go = () => {
      unsent.current?.();
      unsent.current = null;
    };
    window.addEventListener('pagehide', go);
    return () => {
      window.removeEventListener('pagehide', go);
      go();
    };
  }, []);
  const tap = (n: number) => {
    setRating(n);
    setState('rated');
  };
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (rating === null) return;
    onRate(rating, comment.trim()).then(() => setState('sent'), () => setState('failed'));
  };
  return (
    <div className="rate">
      <strong>{state === 'sent' ? 'Thank you. A person reads every one of these.' : question}</strong>
      {state !== 'sent' && (
        <div className="row" role="group" aria-label={question}>
          {([[3, '😍', 'Yes'], [2, '🙂', 'Sort of'], [1, '😕', 'No']] as const).map(([n, face, label]) => (
            <button key={n} type="button" className={`btn ${rating === n ? 'btn-on' : ''}`} aria-pressed={rating === n} onClick={() => tap(n)}>{face} {label}</button>
          ))}
        </div>
      )}
      {(state === 'rated' || state === 'failed') && (
        <form onSubmit={submit} className="stack">
          <textarea aria-label="Anything to add?" rows={2} maxLength={1000} value={comment} onChange={(e) => setComment(e.target.value)} placeholder={rating === 3 ? 'What was the best bit? (optional)' : 'What would have made it better? (optional)'} />
          {state === 'failed' && <div className="error small">That didn’t send. Try again in a moment.</div>}
          <button className="btn btn-primary" type="submit">Send</button>
        </form>
      )}
    </div>
  );
}

/** After the solo demo. */
export function SoloRecap({ visit, signedIn, onAgain }: { visit: Visit; signedIn: boolean; onAgain: () => void }) {
  return (
    <div className="prejoin">
      <div className="card prejoin-card recap-card">
        <Recap visit={visit} onRate={(rating, comment) => send('/api/feedback', { rating, comment, source: visitSource() })}>
          <div className="recap-next">
            <strong>It’s better with people in it</strong>
            <span className="muted">Open a venue, send one link, and up to 50 people can walk in free.</span>
            <div className="row">
              <Link className="btn btn-primary" to={signedIn ? '/app' : '/signup'}>Host an event</Link>
              <Link className="btn" to="/build">Build your own venue</Link>
              <button className="btn" onClick={onAgain}>Play again</button>
            </div>
          </div>
        </Recap>
      </div>
    </div>
  );
}
