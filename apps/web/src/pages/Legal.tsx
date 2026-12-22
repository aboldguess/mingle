import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Logo } from '../components/Logo';
import { useSite, type SiteInfo } from '../site';

/**
 * Terms, privacy, cookies and code of conduct. They describe what this code
 * actually does with data, and fill in the operator's name and contact email
 * from the server's OPERATOR_NAME and CONTACT_EMAIL settings. They are a
 * starting point written for a UK operator: have them reviewed before relying
 * on them (see docs/SELF_HOSTING.md).
 */
type Doc = 'terms' | 'privacy' | 'cookies' | 'conduct';

const TITLES: Record<Doc, string> = { terms: 'Terms of use', privacy: 'Privacy notice', cookies: 'Cookies and local storage', conduct: 'Code of conduct' };
const UPDATED = '22 December 2026';

export function LegalPage({ doc }: { doc: Doc }) {
  const site = useSite();
  if (!site) return <div className="auth-wrap muted">Loading…</div>;
  const contact = site.contactEmail ? <a href={`mailto:${site.contactEmail}`}>{site.contactEmail}</a> : <>the contact details on this site</>;
  return (
    <div className="legal">
      <Logo />
      <nav className="legal-nav" aria-label="Policies">
        {(Object.keys(TITLES) as Doc[]).map((d) => (d === doc ? <strong key={d}>{TITLES[d]}</strong> : <Link key={d} to={`/${d}`}>{TITLES[d]}</Link>))}
      </nav>
      <h1>{TITLES[doc]}</h1>
      <p className="small muted">Last updated {UPDATED}</p>
      {!site.contactEmail && (
        <p className="template-note">
          Note for whoever runs this server: set <code>OPERATOR_NAME</code> and <code>CONTACT_EMAIL</code>, and have these pages reviewed before inviting the public.
        </p>
      )}
      {doc === 'terms' && <Terms site={site} contact={contact} />}
      {doc === 'privacy' && <Privacy site={site} contact={contact} />}
      {doc === 'cookies' && <Cookies />}
      {doc === 'conduct' && <Conduct contact={contact} />}
    </div>
  );
}

function Terms({ site, contact }: { site: SiteInfo; contact: ReactNode }) {
  return (
    <>
      <p>This Mingle server is run by <strong>{site.operatorName}</strong> ("we"). By creating an account or joining an event you agree to these terms.</p>
      <h2>Using Mingle</h2>
      <ul>
        <li>You must be at least 16, or have permission from a parent or guardian.</li>
        <li>Keep your password to yourself. You are responsible for what happens under your account.</li>
        <li>Follow the <Link to="/conduct">code of conduct</Link>. Hosts and we may mute, remove or ban anyone who doesn't, and we may close accounts that are used for abuse.</li>
        <li>Don't try to break, overload or get around the security of the service, and don't use it to break the law.</li>
      </ul>
      <h2>Your content</h2>
      <p>You own what you say, show and share. You let us carry it to the other people in your event, which is what the service does. Event hosts are responsible for their events and for having the right to show what they put on the big screen.</p>
      <h2>Paid plans</h2>
      <p>{site.billingEnabled ? 'Paid plans are billed in advance through Stripe and renew until cancelled. You can cancel at any time from Plan & billing; you keep paid features until the end of the period you paid for.' : 'This server does not currently take payments.'}</p>
      <h2>Availability</h2>
      <p>We work to keep Mingle running and your data safe, but the service is provided as it is, without guarantees that it will always be available or free of faults. Nothing in these terms limits liability that cannot be limited by law, including for death or personal injury caused by negligence, or for fraud.</p>
      <h2>Changes and contact</h2>
      <p>We may update these terms and will say so on this page. Questions: {contact}. These terms are governed by the laws of England and Wales.</p>
    </>
  );
}

function Privacy({ site, contact }: { site: SiteInfo; contact: ReactNode }) {
  return (
    <>
      <p><strong>{site.operatorName}</strong> is the controller of personal data on this Mingle server. Contact us about anything on this page at {contact}.</p>
      <h2>What we keep, and why</h2>
      <table className="table small">
        <thead><tr><th>Data</th><th>Why</th><th>How long</th></tr></thead>
        <tbody>
          <tr><td>Account: name, email, password (stored only as a one-way hash)</td><td>To give you an account (contract)</td><td>Until you ask us to delete it</td></tr>
          <tr><td>Sign-in sessions: a random token, IP address, browser name</td><td>To keep you signed in and secure (legitimate interests)</td><td>30 days</td></tr>
          <tr><td>Organisations, teams, invitations, events you schedule</td><td>To run the service (contract)</td><td>Until deleted by you or your organisation</td></tr>
          <tr><td>Slides, files and whiteboards shared at an event, with the name of who shared them, and a list of who attended</td><td>To show them on the venue's screens and give delegates the event's debrief pack (contract, legitimate interests)</td><td>Until the organiser deletes them, and from 30 days after the event, or longer on the organiser's paid plan</td></tr>
          <tr><td>Audit log of sign-ins and admin actions, with IP address</td><td>Security and accountability (legitimate interests)</td><td>Up to 12 months</td></tr>
          <tr><td>Reports you make or that are made about you, and event bans</td><td>Keeping events safe (legitimate interests)</td><td>Up to 12 months</td></tr>
          <tr><td>Billing: Stripe customer and subscription ids (no card details)</td><td>To take payment (contract, legal obligation)</td><td>As long as the law requires</td></tr>
          <tr><td>What you did at an event, added up: how long you stayed, how long you talked with each person, talks watched, reactions, and your answer to “was it worth your time?”. Your route round the venue is never sent</td><td>To give the organiser a report without names, and to improve Mingle (legitimate interests)</td><td>Up to 12 months</td></tr>
          <tr><td>Counts of visits, the site they came from and how far they got, with nothing that identifies you; demo feedback you choose to send</td><td>To see what's working (legitimate interests)</td><td>Counts are kept; feedback up to 12 months</td></tr>
          <tr><td>Error reports from your browser (message, page, browser name)</td><td>Fixing faults (legitimate interests)</td><td>Briefly, in rotating server logs</td></tr>
        </tbody>
      </table>
      <h2>During an event</h2>
      <p>Your camera, microphone, screen share, chat, emotes, captions, name tag and position in the venue are sent live to the other people in the event through our media server. <strong>We do not record or store them.</strong> Captions are made by your browser's own speech recognition, which may send audio to your browser maker (for example Google, in Chrome). Slides and files you share at an event are kept with the event: they appear on the venue's screens and in the event's debrief pack, which the organiser, the people who attended and the people who registered can download afterwards. The organiser can hide or delete them, and you can delete your own. Business cards you collect are kept in your own browser.</p>
      <h2>Who else sees it</h2>
      <p>The people in your event, as above. Service providers who help us run Mingle, only for that purpose: {site.billingEnabled ? 'Stripe (payments), ' : ''}our email provider (sending you emails){', '}and, if we use it, a hosted video service such as LiveKit Cloud. We don't sell your data or use it for advertising.</p>
      <h2>Your rights</h2>
      <p>You can ask for a copy of your data, to correct it, to delete it, or to object to how we use it, by emailing {contact}. If you're unhappy with our answer you can complain to the Information Commissioner's Office (ico.org.uk).</p>
    </>
  );
}

function Cookies() {
  return (
    <>
      <p>Mingle uses only what it needs to work, so it doesn't ask for cookie consent. There are no advertising or tracking cookies.</p>
      <table className="table small">
        <thead><tr><th>Name</th><th>Type</th><th>What it does</th><th>Lasts</th></tr></thead>
        <tbody>
          <tr><td><code>mingle_session</code></td><td>Cookie</td><td>Keeps you signed in</td><td>30 days, or until you sign out</td></tr>
          <tr><td><code>mingle_guest</code></td><td>Cookie</td><td>Recognises a guest who rejoins an event, so a host's ban sticks</td><td>1 year</td></tr>
          <tr><td><code>mingle.source</code>, <code>mingle.step.*</code></td><td>Session storage</td><td>Which site you came from, and which steps this tab has already counted, so nobody is counted twice</td><td>Until you close the tab</td></tr>
          <tr><td><code>mingle.*</code></td><td>Local storage</td><td>Your avatar, name tag, collected business cards, people you blocked and which tips you've seen, kept in your browser only</td><td>Until you clear it</td></tr>
        </tbody>
      </table>
      <p>If you pay for a plan, Stripe's checkout pages set their own cookies to prevent fraud; see Stripe's privacy policy.</p>
    </>
  );
}

function Conduct({ contact }: { contact: ReactNode }) {
  return (
    <>
      <p>Mingle is for meeting people. Treat everyone the way you would at a good in-person event.</p>
      <ul>
        <li><strong>Be kind and professional.</strong> No harassment, bullying, threats or following people around who've moved away.</li>
        <li><strong>No hate.</strong> Nothing that attacks people for who they are, including race, religion, sex, gender identity, sexual orientation, disability or age.</li>
        <li><strong>Keep it clean.</strong> No sexual or explicit content, on camera, on the big screen, in chat or on your name tag.</li>
        <li><strong>Be yourself.</strong> Don't pretend to be someone else.</li>
        <li><strong>No spam.</strong> Don't flood chat or pitch people who haven't asked.</li>
        <li><strong>Respect privacy.</strong> Don't record or share other people without their permission.</li>
      </ul>
      <h2>If something goes wrong</h2>
      <p>Open <strong>People</strong>, press <strong>⋯</strong> next to the person and choose <strong>Block</strong> to stop seeing and hearing them, or <strong>Report</strong> to tell the host and the people who run this server. Hosts can mute, remove and ban. For anything serious, or if the host is the problem, email {contact}.</p>
    </>
  );
}
