import { useEffect, useState } from 'react';
import { CHALLENGES, type ChallengeState } from './challenge';
import { clock } from './metrics';

/** The solo demo's list of small wins, with a clock that starts when you move. */
export function ChallengeList(props: {
  state: ChallengeState;
  touch: boolean;
  secretDistance: () => number | null;
  nearSomeone: () => boolean;
  onSwap: () => void;
  onFinish: () => void;
}) {
  const { state, touch } = props;
  const [now, setNow] = useState(Date.now());
  const [folded, setFolded] = useState(false);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 400);
    return () => clearInterval(t);
  }, []);
  const finished = state.finishedAt !== null;
  const elapsed = state.startedAt ? ((state.finishedAt ?? now) - state.startedAt) / 1000 : 0;
  const next = CHALLENGES.find((c) => !state.done.includes(c.id));
  const d = props.secretDistance();
  const heat = d === null || state.done.includes('secret') ? null : d < 7 ? '🔥 Very warm' : d < 15 ? '♨️ Getting warm' : null;
  const canSwap = touch && !state.done.includes('card') && props.nearSomeone();

  if (finished) {
    return (
      <div className="challenge challenge-done" role="status">
        <strong>Room worked in {clock(elapsed)}</strong>
        <span>Every challenge done. Stay as long as you like.</span>
        <button className="btn btn-sm" onClick={props.onFinish}>See your scorecard{!touch && <> <kbd>G</kbd></>}</button>
      </div>
    );
  }
  return (
    <div className={`challenge ${folded ? 'folded' : ''}`}>
      <button className="challenge-head" onClick={() => setFolded((f) => !f)} aria-expanded={!folded}>
        <strong>Work the room</strong>
        <span>{state.done.length}/{CHALLENGES.length}</span>
        <span className="challenge-clock">{clock(elapsed)}</span>
      </button>
      {!folded && (
        <ul>
          {CHALLENGES.filter((c) => !touch || c.id === next?.id).map((c) => {
            const done = state.done.includes(c.id);
            return (
              <li key={c.id} className={done ? 'done' : c.id === next?.id ? 'next' : ''}>
                <span aria-hidden>{done ? '✓' : '○'}</span>
                <span>
                  {c.text}
                  {c.id === 'confetti' && !done && state.shots > 0 ? ` (${state.shots}/3)` : ''}
                  {c.id === next?.id && <small>{touch && 'touch' in c ? c.touch : c.hint}</small>}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {heat && <div className="challenge-heat">{heat}</div>}
      {canSwap && <button className="btn btn-sm" onClick={props.onSwap}>🤝 Swap cards</button>}
    </div>
  );
}
