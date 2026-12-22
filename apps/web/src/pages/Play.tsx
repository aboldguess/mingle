import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { usePassport } from '../passport';
import { Logo } from '../components/Logo';
import { type JoinChoices, PreJoinStudio } from '../components/PreJoinStudio';
import { SoloRecap } from '../components/Recap';
import { pulse } from '../pulse';
import { useSession } from '../session';
import { lastVisit, type Visit } from '../world/metrics';
import { resolveVenue } from '../world/venue';
import { WorldView } from '../world/WorldView';

/** Solo demo: wander the venue with a crowd of bots, no account or server media needed. */
export function PlayPage() {
  const { me } = useSession();
  const [params] = useSearchParams();
  const venue = params.get('venue') ?? undefined;
  const { color, setColor, profile, setProfile } = usePassport();
  const [choices, setChoices] = useState<JoinChoices | null>(null);
  const [done, setDone] = useState<Visit | null>(null);
  useEffect(() => pulse('demo_open'), []);

  if (done) return <SoloRecap visit={done} signedIn={Boolean(me)} onAgain={() => setDone(null)} />;

  if (choices) {
    return (
      <WorldView
        mode="solo"
        name={choices.username || 'You'}
        color={color}
        profile={profile}
        title={resolveVenue(venue).name}
        venue={venue}
        soloCamera={choices.videoEnabled ? { deviceId: choices.videoDeviceId } : undefined}
        onLeave={() => {
          setDone(lastVisit());
          setChoices(null);
        }}
      />
    );
  }

  return (
    <div className="prejoin">
      <div className="card prejoin-card prejoin-wide stack">
        <Logo />
        <div>
          <h1 style={{ marginBottom: '0.2rem' }}>Try the venue solo</h1>
          <p className="muted small" style={{ margin: 0 }}>
            A room full of friendly bots, six small challenges, about three minutes. No sign-up.
          </p>
        </div>
        <PreJoinStudio defaultName={me?.user.name ?? ''} color={color} onColor={setColor} profile={profile} onProfile={setProfile} joinLabel="Enter the venue" withMic={false} quick onJoin={setChoices} />
        <p className="small muted" style={{ margin: 0 }}>
          Keyboard and mouse, or thumbs on a phone. Want real people? <Link to={me ? '/app' : '/signup'}>Host an event</Link>.
        </p>
      </div>
    </div>
  );
}
