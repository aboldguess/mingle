import { Link } from 'react-router-dom';
import { AvatarColorPicker, LookFields, ProfileFields } from '../components/AvatarColorPicker';
import { AvatarPreview } from '../components/AvatarPreview';
import { TopBar } from '../components/TopBar';
import { linkedInLabel, normaliseLinkedIn } from '../linkedin';
import { usePassport } from '../passport';
import { useSession } from '../session';

const STATUS: Record<string, string> = {
  local: 'Saved in this browser',
  loading: 'Loading your Passport…',
  synced: 'Saved to your account',
  saving: 'Saving…',
  error: 'Couldn’t reach the server. Your changes are kept in this browser.',
};

/** Mingle Passport: how you look and what your card says, at every event. */
export function PassportPage() {
  const { me } = useSession();
  const { color, setColor, profile, setProfile, status, signedIn } = usePassport();
  const name = me?.user.name ?? 'You';
  const linkedin = normaliseLinkedIn(profile.linkedin ?? '');
  return (
    <div className="page">
      <TopBar />
      <main className="page-main stack">
        <div className="row spread">
          <div>
            <h1 style={{ marginBottom: '0.2rem' }}>Your Mingle Passport</h1>
            <p className="muted" style={{ margin: 0 }}>Set it once and look like yourself at every event, on any computer.</p>
          </div>
          <span className={`sync-pill sync-${status}`} role="status">{STATUS[status]}</span>
        </div>
        {!signedIn && (
          <div className="notice">
            This Passport lives in this browser only. <Link to="/signup?next=/passport">Create an account</Link> or <Link to="/login?next=/passport">sign in</Link> to take it to every computer.
          </div>
        )}
        <div className="passport-grid">
          <div className="card passport-preview">
            <AvatarPreview name={name} color={color} look={profile.look} video={null} />
            <div className="passport-card">
              <div className="small muted">Business card</div>
              <strong>{name}</strong>
              {profile.pronouns && <span className="muted small"> ({profile.pronouns})</span>}
              {profile.tag && <div className="small">Ask me about <strong>{profile.tag}</strong></div>}
              {profile.goal && <div className="small">Here to <strong>{profile.goal}</strong></div>}
              {profile.contact && <div className="small muted">{profile.contact}</div>}
              {linkedin && (
                <div className="small li-row">
                  <span className="li-mark" aria-hidden>in</span> {linkedInLabel(linkedin)}
                </div>
              )}
            </div>
          </div>
          <div className="card stack">
            <h2 style={{ margin: 0 }}>Look</h2>
            <AvatarColorPicker value={color} onChange={setColor} />
            <LookFields value={profile.look} onChange={(look) => setProfile({ ...profile, look })} />
            <h2 style={{ margin: '0.5rem 0 0' }}>Name tag and card</h2>
            <ProfileFields value={profile} onChange={setProfile} />
            <p className="small muted" style={{ margin: 0 }}>
              Your card, including your LinkedIn, is only shared with the person you hand it to (stand next to them and press <kbd>E</kbd>). It never shows on your name tag. Your webcam framing is set on the way into each event.
            </p>
          </div>
        </div>
      </main>
    </div>
  );
}
