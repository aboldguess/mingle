import { Component, type ReactNode } from 'react';
import { reportClientError } from '../site';

const RELOADED = 'mingle.reloadedAt';

/** After an update, a tab opened before it asks for files that no longer exist. Fetch the new page, but never in a loop. */
export function reloadOnce(): boolean {
  try {
    const last = Number(sessionStorage.getItem(RELOADED) ?? 0);
    if (Date.now() - last < 30_000) return false;
    sessionStorage.setItem(RELOADED, String(Date.now()));
  } catch {
    return false;
  }
  window.location.reload();
  return true;
}

const isStale = (e: Error) => /dynamically imported module|module script failed|Failed to fetch|preload/i.test(e.message);

/** If a screen breaks, say so and offer a way back instead of a blank page. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error) {
    if (isStale(error) && reloadOnce()) return;
    reportClientError('render', error);
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="auth-wrap">
        <div className="card auth-card stack" role="alert">
          <h1>Something broke on our side</h1>
          <p className="muted" style={{ margin: 0 }}>It has been reported. Reloading usually sorts it out, and if you were at an event you can walk straight back in.</p>
          <div className="row">
            <button className="btn btn-primary" onClick={() => window.location.reload()}>Reload</button>
            <a className="btn" href="/">Home page</a>
          </div>
        </div>
      </div>
    );
  }
}
