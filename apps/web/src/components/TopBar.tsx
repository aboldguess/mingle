import { Link, NavLink } from 'react-router-dom';
import { useSession } from '../session';
import { Logo } from './Logo';

/** Header for your own pages (Passport, connections), which belong to you rather than a team. */
export function TopBar() {
  const { me } = useSession();
  return (
    <header className="topbar">
      <Logo to={me ? '/app' : '/'} />
      <nav className="row" style={{ gap: '0.3rem' }}>
        <NavLink className="topbar-link" to="/passport">Passport</NavLink>
        <NavLink className="topbar-link" to="/connections">Connections</NavLink>
        {me ? (
          <Link className="btn btn-sm" to="/app">Dashboard</Link>
        ) : (
          <Link className="btn btn-sm" to="/login">Sign in</Link>
        )}
      </nav>
    </header>
  );
}
