import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, pounds, type AddonInfo, type PlanInfo, type PlansResponse } from '../api';
import { Logo } from '../components/Logo';
import { useSession } from '../session';

const FEATURES = [
  { icon: '📺', title: 'Your face on a telly', body: 'Everyone is a walking, CRT-headed avatar and your webcam is the picture on the screen. No more grid of tiny rectangles.' },
  { icon: '🗣️', title: 'Talk by walking over', body: 'Proximity voice: people get louder as you approach and fade as you wander off, panned left and right like real life. Five conversations, one room, no chaos.' },
  { icon: '🎤', title: 'Keynotes on a giant screen', body: 'Step into the glowing ring on stage and your camera or shared screen fills the auditorium, with your mic reaching every seat.' },
  { icon: '🎉', title: 'A confetti cannon', body: 'Click to launch harmless confetti at colleagues. Splats are counted. Morale is not optional.' },
  { icon: '🛂', title: 'Real events, real controls', body: 'Shareable invite links, a queue at the door, host mute and remove, members-only events, teams and roles.' },
  { icon: '🌐', title: 'Just a browser', body: 'Nothing to install. WASD to walk, mouse to look. Built on a media server that scales to hundreds of attendees.' },
];

/** Renders the real venue behind the hero, with bots milling about. Loaded lazily so the page paints first. */
function LiveBackdrop() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    let disposed = false;
    let cleanup: (() => void) | undefined;
    void Promise.all([import('../world/engine'), import('../world/bots')]).then(([{ World }, { BotCrowd }]) => {
      if (disposed || !ref.current) return;
      try {
        const world = new World(ref.current, { mode: 'attract', localId: 'viewer', name: 'Viewer', color: '#ff006e' });
        const bots = new BotCrowd(world, { lobby: 12, audience: 6, keynote: true, blastPlayer: false });
        world.start();
        // Bots throw a bit of confetti at each other for show.
        const timer = setInterval(() => {
          const ids = bots.ids;
          const a = world.remotePosition(ids[Math.floor(Math.random() * ids.length)]!);
          const b = world.remotePosition(ids[Math.floor(Math.random() * ids.length)]!);
          if (a && b && a !== b && a.z > 0 && b.z > 0) {
            const from = a.clone().setY(1.5);
            const dir = b.clone().setY(1.6).sub(from).normalize();
            dir.y += 0.08;
            world.remoteBlast('show', from.addScaledVector(dir, 0.6), dir, ['#ff006e', '#ffbe0b', '#06d6a0', '#3a86ff'][Math.floor(Math.random() * 4)]!);
          }
        }, 1800);
        // Nobody's looking: stop drawing. Saves a phone's battery while you read the prices.
        let onScreen = true;
        const settle = () => (onScreen && document.visibilityState === 'visible' ? world.start() : world.stop());
        const seen = new IntersectionObserver(([e]) => {
          onScreen = e!.isIntersecting;
          settle();
        });
        seen.observe(ref.current);
        document.addEventListener('visibilitychange', settle);
        cleanup = () => {
          seen.disconnect();
          document.removeEventListener('visibilitychange', settle);
          clearInterval(timer);
          bots.dispose();
          world.dispose();
        };
      } catch {
        /* No WebGL: the gradient backdrop stays. */
      }
    });
    return () => {
      disposed = true;
      cleanup?.();
    };
  }, []);
  return <div ref={ref} className="hero-backdrop" aria-hidden />;
}

export function LandingPage() {
  const { me } = useSession();
  const navigate = useNavigate();
  const [plans, setPlans] = useState<PlanInfo[]>([]);
  const [addons, setAddons] = useState<AddonInfo[]>([]);
  const [code, setCode] = useState('');

  useEffect(() => {
    api<PlansResponse>('/plans')
      .then((r) => {
        setPlans(r.plans);
        setAddons(r.addons);
      })
      .catch(() => setPlans([]));
  }, []);

  const joinByCode = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = code.trim().toLowerCase().replace(/.*\/m\//, '');
    if (clean) navigate(`/m/${clean}`);
  };

  return (
    <div className="landing">
      <section className="hero-3d">
        <LiveBackdrop />
        <header className="topbar topbar-over">
          <Logo />
          <div className="row">
            <a href="#how">How it works</a>
            <a href="#pricing">Pricing</a>
            {me ? (
              <Link className="btn btn-primary" to="/app">Open Mingle</Link>
            ) : (
              <>
                <Link className="btn btn-ghost" to="/login">Sign in</Link>
                <Link className="btn btn-primary" to="/signup">Sign up free</Link>
              </>
            )}
          </div>
        </header>
        <div className="hero-copy">
          <div className="sticker">MINGLE</div>
          <h1>Where Zoom Meets Doom</h1>
          <p>
            Ditch the grid of faces. Mingle drops you into a 3D venue as a walking, talking telly-headed avatar with your webcam for a face. Work the room at
            a networking event, catch a keynote in the auditorium, and pelt your colleagues with confetti.
          </p>
          <div className="row hero-ctas">
            <Link className="btn btn-primary btn-lg btn-chunky" to="/play">▶ Play the demo</Link>
            <Link className="btn btn-lg btn-chunky btn-light" to={me ? '/app' : '/signup'}>Host an event</Link>
          </div>
          <form onSubmit={joinByCode} className="row hero-join">
            <input aria-label="Event code or link" placeholder="Got an invite? Paste the code or link" value={code} onChange={(e) => setCode(e.target.value)} />
            <button className="btn" type="submit" disabled={!code.trim()}>Join</button>
          </form>
        </div>
      </section>

      <section className="section" id="how">
        <h2 className="section-title">Meetings you can actually walk around in</h2>
        <div className="grid grid-3">
          {FEATURES.map((f) => (
            <div className="card feature-card" key={f.title}>
              <div className="feature-icon" aria-hidden>{f.icon}</div>
              <h3>{f.title}</h3>
              <p className="muted" style={{ margin: 0 }}>{f.body}</p>
            </div>
          ))}
        </div>
        <div className="venues">
          <div className="venue-card venue-lobby">
            <h3>The networking lobby</h3>
            <p>High tables, a juice bar, sofas and a giant mascot statue to meet by. Drift between huddles like a real mixer.</p>
          </div>
          <div className="venue-card venue-aud">
            <h3>The auditorium</h3>
            <p>Rows of seats, a stage with a spotlight and a cinema-sized screen. The presenter’s voice reaches everyone; the audience hushes.</p>
          </div>
        </div>
        <Link className="build-strip" to="/build">
          <img src="/builder.webp" alt="" loading="lazy" width="1240" height="560" />
          <span>
            <strong>Build your own venue</strong>
            Pull walls, drop in sofas, put your logo up, then walk in. No account needed to try it.
          </span>
        </Link>
      </section>

      <section className="section" id="pricing">
        <h2 className="section-title">Simple pricing</h2>
        <p className="muted" style={{ textAlign: 'center' }}>Per organisation, not per seat. Delegates always get in free, and no event is ever cut off.</p>
        <div className="grid">
          {plans.map((p) => (
            <div key={p.id} className={`card plan-card ${p.id === 'host' ? 'featured' : ''}`}>
              <div className="row spread">
                <h3 style={{ margin: 0 }}>{p.name}</h3>
                {p.id === 'host' && <span className="badge badge-brand">Best for regulars</span>}
              </div>
              <div className="small muted">{p.tagline}</div>
              <div className="price">{pounds(p.monthlyPence)}<span className="muted small"> /month</span></div>
              <ul>
                {p.highlights.map((h) => (
                  <li key={h.text}>
                    {h.text}
                    {h.soon && <span className="small muted"> (coming soon)</span>}
                  </li>
                ))}
              </ul>
              <Link className={`btn ${p.id === 'host' ? 'btn-primary' : ''}`} to={me ? '/app' : '/signup'} style={{ width: '100%' }}>
                {p.id === 'free' ? 'Get started' : `Choose ${p.name}`}
              </Link>
            </div>
          ))}
        </div>
        {addons.length > 0 && (
          <div className="card" style={{ marginTop: '1rem' }}>
            <h3 style={{ marginTop: 0 }}>Just one event? Unlock what you need</h3>
            <p className="small muted" style={{ marginTop: 0 }}>On Free or Host, pay once for a single event. No subscription.</p>
            <ul className="addon-list">
              {addons.map((a) => (
                <li key={a.id}>
                  <strong>{a.name}</strong> <span className="muted">{pounds(a.pricePence)}{a.stackable ? ' each' : ''}</span>
                  {!a.available && <span className="small muted"> (coming soon)</span>}
                  <div className="small muted">{a.description}</div>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>
      <footer className="footer">
        © {new Date().getFullYear()} Mingle · Where Zoom Meets Doom
        <span className="footer-links"> · <Link to="/terms">Terms</Link> · <Link to="/privacy">Privacy</Link> · <Link to="/cookies">Cookies</Link> · <Link to="/conduct">Code of conduct</Link></span>
      </footer>
    </div>
  );
}
