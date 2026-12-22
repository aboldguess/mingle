import { useCallback, useEffect, useState } from 'react';
import { NavLink, Outlet, useNavigate, useOutletContext, useParams } from 'react-router-dom';
import { api, type OrgDetails } from '../api';
import { useSession } from '../session';
import { useSite } from '../site';
import { EmailOffNote } from './EmailOffNote';
import { Logo } from './Logo';

export interface OrgOutlet {
  details: OrgDetails;
  reload: () => Promise<void>;
}

export function useOrg(): OrgOutlet {
  return useOutletContext<OrgOutlet>();
}

export function AppShell() {
  const { orgId } = useParams();
  const { me, logout } = useSession();
  const navigate = useNavigate();
  const [details, setDetails] = useState<OrgDetails | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      setDetails(await api<OrgDetails>(`/orgs/${orgId}`));
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    }
  }, [orgId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  if (error) {
    return (
      <div className="auth-wrap">
        <div className="card stack">
          <p className="error">{error}</p>
          <button className="btn" onClick={() => navigate('/app')}>Go to my workspace</button>
        </div>
      </div>
    );
  }
  if (!details || !me) return <div className="auth-wrap muted">Loading…</div>;
  const isAdmin = details.role !== 'member';

  return (
    <div className="shell">
      <aside className="sidebar">
        <Logo to={`/app/${orgId}`} />
        {me.orgs.length > 1 ? (
          <select aria-label="Switch organisation" value={orgId} onChange={(e) => navigate(`/app/${e.target.value}`)} style={{ marginTop: '1rem' }}>
            {me.orgs.map((o) => (
              <option key={o.id} value={o.id}>{o.name}</option>
            ))}
          </select>
        ) : (
          <div className="muted small" style={{ marginTop: '1rem' }}>{details.org.name}</div>
        )}
        <nav>
          <NavLink end to={`/app/${orgId}`}>Events</NavLink>
          <NavLink to={`/app/${orgId}/venues`}>Venues</NavLink>
          <NavLink to={`/app/${orgId}/team`}>Team</NavLink>
          {isAdmin && <NavLink to={`/app/${orgId}/billing`}>Plan &amp; billing</NavLink>}
          {isAdmin && <NavLink to={`/app/${orgId}/settings`}>Settings</NavLink>}
          {isAdmin && <NavLink to={`/app/${orgId}/audit`}>Audit log</NavLink>}
        </nav>
        <nav className="nav-you" aria-label="You">
          <div className="small muted nav-heading">You</div>
          <NavLink to="/passport">Passport</NavLink>
          <NavLink to="/connections">People you met</NavLink>
          {me.isPlatformAdmin && <NavLink to="/launch">Launch numbers</NavLink>}
        </nav>
        <div className="spacer" />
        <div className="small muted" style={{ marginTop: '1rem' }}>
          <div>{me.user.name}</div>
          <div>{me.user.email}</div>
          <div className="row" style={{ marginTop: '0.25rem' }}>
            <span className="badge badge-brand">{details.plan.name}</span>
            <button
              className="btn btn-sm"
              onClick={async () => {
                await logout();
                navigate('/');
              }}
            >
              Sign out
            </button>
          </div>
        </div>
      </aside>
      <main className="main">
        {me.user.emailVerified === false && <VerifyBanner email={me.user.email} />}
        <Outlet context={{ details, reload } satisfies OrgOutlet} />
      </main>
    </div>
  );
}

function VerifyBanner({ email }: { email: string }) {
  const [state, setState] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');
  const [message, setMessage] = useState('');
  const site = useSite();
  const send = async () => {
    setState('sending');
    try {
      await api('/auth/verify-email/send', { body: {} });
      setState('sent');
    } catch (err) {
      setMessage((err as Error).message);
      setState('error');
    }
  };
  return (
    <div className="verify-banner small" role="status">
      {state === 'sent' ? (
        <>
          Sent. Check {email} for a link from Mingle.
          {site && !site.emailEnabled && <EmailOffNote />}
        </>
      ) : (
        <>
          Please confirm your email ({email}) so invitations and password resets reach you.{' '}
          <button className="btn btn-sm" onClick={send} disabled={state === 'sending'}>{state === 'sending' ? 'Sending…' : 'Resend the link'}</button>
          {state === 'error' && <span className="error"> {message}</span>}
        </>
      )}
    </div>
  );
}
