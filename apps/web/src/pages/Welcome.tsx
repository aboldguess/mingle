import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { Logo } from '../components/Logo';
import { useSession } from '../session';

const using = new Map<string, Promise<{ saved: number; hasPassword: boolean }>>();

/** Where emailed sign-in and "save your Passport" links land. */
export function WelcomePage() {
  const [params] = useSearchParams();
  const { refresh } = useSession();
  const token = params.get('token') ?? '';
  const [state, setState] = useState<{ kind: 'working' } | { kind: 'done'; saved: number; hasPassword: boolean } | { kind: 'failed'; message: string }>({ kind: 'working' });

  useEffect(() => {
    let live = true;
    // One request per token, even when React runs this effect twice in development.
    using.set(token, using.get(token) ?? api('/auth/magic', { body: { token } }));
    using
      .get(token)!
      .then(async (r) => {
        await refresh();
        if (live) setState({ kind: 'done', saved: r.saved, hasPassword: r.hasPassword });
      })
      .catch((e: Error) => live && setState({ kind: 'failed', message: e.message }));
    return () => {
      live = false;
    };
  }, [token, refresh]);

  return (
    <div className="auth-wrap">
      <div className="card auth-card stack">
        <Logo />
        {state.kind === 'working' && <h1>Signing you in…</h1>}
        {state.kind === 'failed' && (
          <>
            <h1>That link didn’t work</h1>
            <p className="muted">{state.message}</p>
            <Link className="btn btn-primary" to="/login">Sign in</Link>
          </>
        )}
        {state.kind === 'done' && (
          <>
            <h1>{state.saved > 0 ? 'Your Passport is saved' : 'You’re signed in'}</h1>
            <p>
              {state.saved > 0
                ? `The ${state.saved === 1 ? 'card' : `${state.saved} cards`} people gave you ${state.saved === 1 ? 'is' : 'are'} in your connections book, and your avatar will follow you to every event.`
                : 'Welcome back.'}
            </p>
            <div className="row">
              <Link className="btn btn-primary" to={state.saved > 0 ? '/connections' : '/app'}>{state.saved > 0 ? 'See the people you met' : 'Go to your dashboard'}</Link>
              <Link className="btn" to="/passport">Your Passport</Link>
            </div>
            {!state.hasPassword && <p className="small muted" style={{ margin: 0 }}>No password needed: next time, ask for a sign-in link on the sign-in page.</p>}
          </>
        )}
      </div>
    </div>
  );
}
