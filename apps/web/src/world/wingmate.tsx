import type { Match } from './match';

/** Interest tags for the solo demo and for events whose organiser set none. */
export const DEMO_INTERESTS = ['AI', 'Climate tech', 'Design', 'Fundraising', 'Hiring', 'Community', 'Hardware', 'Open source', 'Health', 'Games'];
export const MAX_INTERESTS = 5;
/** How many waves you can have waiting for an answer at once. */
export const MAX_WAVES = 3;

export interface WingmateState {
  /** People we waved at who haven't waved back. */
  outgoing: Set<string>;
  /** People who waved at us that we haven't answered. */
  incoming: Map<string, string>;
  /** Both waved: a beacon shows over their head until we meet. */
  mutual: Map<string, string>;
}

/**
 * Wingmate: pick your interests, see who's worth meeting right now and why,
 * and wave at them. Only the person you wave at sees it; when they wave back,
 * you each get a beacon over the other's head until you meet.
 */
export function WingmatePanel(props: {
  tags: string[];
  picked: string[];
  onPick: (tags: string[]) => void;
  matches: Match[];
  waves: WingmateState;
  hasProfile: boolean;
  onWave: (id: string, name: string) => void;
  onGoTo: (id: string) => void;
  onClose: () => void;
}) {
  const { tags, picked, matches, waves } = props;
  const toggle = (t: string) => {
    if (picked.includes(t)) props.onPick(picked.filter((x) => x !== t));
    else if (picked.length < MAX_INTERESTS) props.onPick([...picked, t]);
  };
  const incoming = [...waves.incoming.entries()];
  const mutual = [...waves.mutual.entries()];
  return (
    <aside className="host-panel world-panel wingmate" aria-label="Wingmate">
      <div className="row spread">
        <strong>💘 Wingmate</strong>
        <button className="btn btn-sm" onClick={props.onClose} aria-label="Close">✕</button>
      </div>
      <p className="small muted" style={{ margin: 0 }}>
        Pick what you’re into and I’ll point out people worth meeting. A wave is private: only they see it, and if they wave back you’ll both get a beacon to follow.
      </p>

      <div>
        <div className="small" style={{ fontWeight: 600, marginBottom: 4 }}>
          Your interests <span className="muted">({picked.length}/{MAX_INTERESTS})</span>
        </div>
        <div className="tag-chips">
          {tags.map((t) => (
            <button key={t} type="button" className={`tag-chip ${picked.includes(t) ? 'on' : ''}`} aria-pressed={picked.includes(t)} onClick={() => toggle(t)} disabled={!picked.includes(t) && picked.length >= MAX_INTERESTS}>
              {t}
            </button>
          ))}
        </div>
      </div>

      {mutual.length > 0 && (
        <div className="match-note">
          <div className="small" style={{ fontWeight: 600, marginBottom: 2 }}>✨ It’s a match: follow the beacon</div>
          {mutual.map(([id, name]) => (
            <div key={id} className="row spread" style={{ flexWrap: 'nowrap', gap: '0.3rem' }}>
              <span className="small">{name}</span>
              <button className="btn btn-sm" onClick={() => props.onGoTo(id)}>Take me there</button>
            </div>
          ))}
        </div>
      )}

      {incoming.length > 0 && (
        <div className="match-note">
          <div className="small" style={{ fontWeight: 600, marginBottom: 2 }}>👋 Waved at you</div>
          {incoming.map(([id, name]) => (
            <div key={id} className="row spread" style={{ flexWrap: 'nowrap', gap: '0.3rem' }}>
              <span className="small">{name}</span>
              <button className="btn btn-sm btn-primary" onClick={() => props.onWave(id, name)}>Wave back</button>
            </div>
          ))}
        </div>
      )}

      <div>
        <div className="small" style={{ fontWeight: 600, marginBottom: 4 }}>Worth meeting right now</div>
        {matches.length === 0 ? (
          <p className="small muted" style={{ margin: 0 }}>
            {picked.length || props.hasProfile ? 'Nobody here yet who fits. I’ll keep looking as people arrive.' : 'Pick a few interests above (or fill in “Ask me about” and “Here to” on your Passport) and I’ll find people.'}
          </p>
        ) : (
          matches.slice(0, 3).map((m) => {
            const waved = waves.outgoing.has(m.id);
            const matched = waves.mutual.has(m.id);
            return (
              <div key={m.id} className="wingmate-row">
                <div className="small">
                  <strong>{m.name}</strong> {m.reason}
                </div>
                <div className="row" style={{ gap: '0.3rem', flexWrap: 'nowrap' }}>
                  <button className="btn btn-sm" onClick={() => props.onGoTo(m.id)}>Go</button>
                  <button className="btn btn-sm btn-primary" disabled={waved || matched || (waves.outgoing.size >= MAX_WAVES && !waves.incoming.has(m.id))} onClick={() => props.onWave(m.id, m.name)}>
                    {matched ? 'Matched' : waved ? 'Waved' : '👋 Wave'}
                  </button>
                </div>
              </div>
            );
          })
        )}
        {waves.outgoing.size >= MAX_WAVES && <p className="small muted" style={{ margin: '0.3rem 0 0' }}>You have {MAX_WAVES} waves waiting for an answer. Go say hello in person!</p>}
      </div>
    </aside>
  );
}
