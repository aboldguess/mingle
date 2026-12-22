import { pulse } from '../pulse';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { Logo } from '../components/Logo';
import { EmailOffNote } from '../components/EmailOffNote';
import { useSession } from '../session';
import { useSite } from '../site';

/** Only allow same-site relative redirects after sign-in. */
function safeNext(next: string | null): string {
  return next && next.startsWith('/') && !next.startsWith('//') ? next : '/app';
}

export function LoginPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { refresh } = useSession();
  const site = useSite();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const next = safeNext(params.get('next'));
  const [linkState, setLinkState] = useState<'idle' | 'busy' | 'sent'>('idle');

  /** No password needed: we email a one-click link. */
  const sendLink = async () => {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return setError('Enter your email first, then ask for a link.');
    setError(null);
    setLinkState('busy');
    try {
      await api('/auth/magic-link', { body: { email } });
      setLinkState('sent');
    } catch (err) {
      setError((err as Error).message);
      setLinkState('idle');
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api('/auth/login', { body: { email, password } });
      await refresh();
      navigate(next, { replace: true });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-wrap">
      <form className="card auth-card stack" onSubmit={submit}>
        <Logo />
        <h1>Sign in</h1>
        {error && <div className="error" role="alert">{error}</div>}
        <label>Email<input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></label>
        <label>Password<input type="password" autoComplete="current-password" required={linkState === 'idle'} value={password} onChange={(e) => setPassword(e.target.value)} /></label>
        <button className="btn btn-primary" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
        <button type="button" className="btn" disabled={linkState !== 'idle'} onClick={sendLink}>
          {linkState === 'sent' ? 'Check your inbox' : linkState === 'busy' ? 'Sending…' : 'Email me a sign-in link instead'}
        </button>
        {linkState === 'sent' && (
          <div className="notice small">
            If there's an account for {email}, a sign-in link is on its way. It works once, for an hour.
            {site && !site.emailEnabled && <EmailOffNote />}
          </div>
        )}
        <p className="small muted"><Link to={`/forgot-password${email ? `?email=${encodeURIComponent(email)}` : ''}`}>Forgot your password?</Link></p>
        <p className="small muted">New to Mingle? <Link to={`/signup?next=${encodeURIComponent(next)}`}>Create an account</Link></p>
      </form>
    </div>
  );
}

export function SignupPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { refresh } = useSession();
  const [form, setForm] = useState({ name: '', email: params.get('email') ?? '', password: '', orgName: '' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const next = params.get('next');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ orgId: string }>('/auth/signup', { body: { ...form, orgName: form.orgName || undefined } });
      pulse('signup');
      await refresh();
      navigate(next ? safeNext(next) : `/app/${res.orgId}`, { replace: true });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });

  return (
    <div className="auth-wrap">
      <form className="card auth-card stack" onSubmit={submit}>
        <Logo />
        <h1>Create your account</h1>
        <p className="muted small">Free forever for events up to 40 minutes. No credit card needed.</p>
        {error && <div className="error" role="alert">{error}</div>}
        <label>Your name<input required autoComplete="name" value={form.name} onChange={set('name')} /></label>
        <label>Work email<input type="email" required autoComplete="email" value={form.email} onChange={set('email')} /></label>
        <label>Password<input type="password" required minLength={10} autoComplete="new-password" value={form.password} onChange={set('password')} /><span className="small muted">At least 10 characters.</span></label>
        <label>Company or team name <span className="muted small">(optional)</span><input value={form.orgName} onChange={set('orgName')} /></label>
        <button className="btn btn-primary" disabled={busy}>{busy ? 'Creating…' : 'Create account'}</button>
        <p className="small muted">By creating an account you agree to the <Link to="/terms">terms</Link> and <Link to="/privacy">privacy notice</Link>.</p>
        <p className="small muted">Already have an account? <Link to={`/login${next ? `?next=${encodeURIComponent(next)}` : ''}`}>Sign in</Link></p>
      </form>
    </div>
  );
}

export function ForgotPasswordPage() {
  const [params] = useSearchParams();
  const site = useSite();
  const [email, setEmail] = useState(params.get('email') ?? '');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api('/auth/password/forgot', { body: { email } });
      setSent(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-wrap">
      <form className="card auth-card stack" onSubmit={submit}>
        <Logo />
        <h1>Reset your password</h1>
        {sent ? (
          <>
            <p>If there's an account for <strong>{email}</strong>, we've emailed it a link to choose a new password. The link works for an hour.</p>
            {site && !site.emailEnabled && (
              <EmailOffNote />
            )}
            <p className="small muted"><Link to="/login">Back to sign in</Link></p>
          </>
        ) : (
          <>
            <p className="muted small">Enter the email you signed up with and we'll send you a link.</p>
            {error && <div className="error" role="alert">{error}</div>}
            <label>Email<input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></label>
            <button className="btn btn-primary" disabled={busy}>{busy ? 'Sending…' : 'Email me a link'}</button>
            <p className="small muted"><Link to="/login">Back to sign in</Link></p>
          </>
        )}
      </form>
    </div>
  );
}

export function ResetPasswordPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { refresh } = useSession();
  const token = params.get('token') ?? '';
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api('/auth/password/reset', { body: { token, password } });
      await refresh();
      navigate('/app', { replace: true });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-wrap">
      <form className="card auth-card stack" onSubmit={submit}>
        <Logo />
        <h1>Choose a new password</h1>
        {!token && <div className="error">This page needs the link from your email. <Link to="/forgot-password">Send a new one</Link>.</div>}
        {error && (
          <div className="error" role="alert">
            {error} <Link to="/forgot-password">Send a new link</Link>
          </div>
        )}
        <label>New password<input type="password" required minLength={10} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} /><span className="small muted">At least 10 characters. You'll be signed out everywhere else.</span></label>
        <button className="btn btn-primary" disabled={busy || !token}>{busy ? 'Saving…' : 'Save and sign in'}</button>
      </form>
    </div>
  );
}

const verifying = new Map<string, Promise<unknown>>();

export function VerifyEmailPage() {
  const [params] = useSearchParams();
  const { refresh } = useSession();
  const [state, setState] = useState<'working' | 'done' | 'failed'>('working');
  const [message, setMessage] = useState('');
  const token = params.get('token') ?? '';

  useEffect(() => {
    let live = true;
    // One request per token, even when React runs this effect twice in development.
    verifying.set(token, verifying.get(token) ?? api('/auth/verify-email', { body: { token } }));
    verifying.get(token)!
      .then(() => live && (setState('done'), void refresh()))
      .catch((err: Error) => live && (setState('failed'), setMessage(err.message)));
    return () => {
      live = false;
    };
  }, [token, refresh]);

  return (
    <div className="auth-wrap">
      <div className="card auth-card stack">
        <Logo />
        <h1>{state === 'done' ? 'Email confirmed' : state === 'failed' ? 'That link didn\u2019t work' : 'Confirming…'}</h1>
        {state === 'done' && <p>Thanks, your email is confirmed. <Link to="/app">Go to your dashboard</Link></p>}
        {state === 'failed' && <p className="muted">{message}</p>}
      </div>
    </div>
  );
}
