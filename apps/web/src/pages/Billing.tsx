import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, limitText, pounds, type AddonInfo, type PlanInfo, type PlansResponse } from '../api';
import { useOrg } from '../components/AppShell';

interface Purchase {
  id: string;
  addon: string;
  name: string;
  quantity: number;
  amountPence: number;
  paidAt: string | null;
  eventTitle: string;
  eventCode: string;
}

/** The organisation's plan, the other plans, one-off event unlocks and what has been bought. */
export function BillingPage() {
  const { details, reload } = useOrg();
  const [params] = useSearchParams();
  const [plans, setPlans] = useState<PlanInfo[]>([]);
  const [addons, setAddons] = useState<AddonInfo[]>([]);
  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [interval, setBillingInterval] = useState<'month' | 'year'>('month');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const orgId = details.org.id;
  const current = details.org.effectivePlan;
  const checkout = params.get('checkout');

  useEffect(() => {
    api<PlansResponse>('/plans').then((r) => {
      setPlans(r.plans);
      setAddons(r.addons);
    });
    api<{ purchases: Purchase[] }>(`/orgs/${orgId}/billing/purchases`)
      .then((r) => setPurchases(r.purchases))
      .catch(() => setPurchases([]));
    // Stripe redirects back before the webhook may have landed; refresh shortly after.
    if (checkout === 'success') setTimeout(() => void reload(), 2500);
  }, [checkout, reload, orgId]);

  const go = async (path: string, body: unknown, key: string) => {
    setBusy(key);
    setError(null);
    try {
      const { url } = await api<{ url: string }>(path, { body });
      window.location.href = url;
    } catch (e) {
      setError((e as Error).message);
      setBusy(null);
    }
  };

  const hasSubscription = Boolean(details.org.subscriptionStatus && details.org.subscriptionStatus !== 'canceled');
  const limits = details.limits;

  return (
    <div className="stack">
      <h1>Plan &amp; billing</h1>
      {checkout === 'success' && <div className="notice">Thanks! Your plan is being switched on.</div>}
      {checkout === 'cancelled' && <div className="notice">Checkout cancelled. You have not been charged.</div>}
      {!details.billingEnabled && (
        <div className="notice">Payments are not set up on this server yet. The operator runs <code>mingle billing setup</code> to add Stripe keys.</div>
      )}
      {error && <div className="error">{error}</div>}

      <div className="card row spread">
        <div>
          <div className="muted small">Current plan</div>
          <h2 style={{ margin: 0 }}>{details.plan.name}</h2>
          <div className="small muted">
            {limitText(limits.delegatesPerEvent)} delegates per event · {limitText(limits.breakoutRooms)} breakout rooms · {limitText(limits.teamMembers)} organisers
          </div>
          {details.org.subscriptionStatus && (
            <div className="small muted">
              Status: {details.org.subscriptionStatus}
              {details.org.currentPeriodEnd && ` · Renews ${new Date(details.org.currentPeriodEnd).toLocaleDateString()}`}
            </div>
          )}
        </div>
        {hasSubscription && (
          <button className="btn" disabled={busy !== null || !details.billingEnabled} onClick={() => go(`/orgs/${orgId}/billing/portal`, {}, 'portal')}>
            {busy === 'portal' ? 'Opening…' : 'Manage billing and invoices'}
          </button>
        )}
      </div>

      <div className="row">
        <button className={`btn btn-sm ${interval === 'month' ? 'btn-primary' : ''}`} onClick={() => setBillingInterval('month')}>Monthly</button>
        <button className={`btn btn-sm ${interval === 'year' ? 'btn-primary' : ''}`} onClick={() => setBillingInterval('year')}>Yearly (2 months free)</button>
      </div>

      <div className="grid">
        {plans.map((p) => (
          <div key={p.id} className={`card plan-card ${p.id === current ? 'featured' : ''}`}>
            <h3>{p.name}</h3>
            <div className="small muted">{p.tagline}</div>
            <div className="price">
              {pounds(interval === 'year' ? p.annualPence : p.monthlyPence)}
              <span className="muted small"> /{interval === 'year' ? 'year' : 'month'}</span>
            </div>
            <ul>
              {p.highlights.map((h) => (
                <li key={h.text}>
                  {h.text}
                  {h.soon && <span className="small muted"> (coming soon)</span>}
                </li>
              ))}
            </ul>
            {p.id === current ? (
              <span className="badge badge-brand">Current plan</span>
            ) : p.id === 'free' ? null : hasSubscription ? (
              <button className="btn" disabled={busy !== null || !details.billingEnabled} onClick={() => go(`/orgs/${orgId}/billing/portal`, {}, 'portal')}>
                Switch in billing portal
              </button>
            ) : (
              <button
                className="btn btn-primary"
                disabled={busy !== null || !details.billingEnabled}
                onClick={() => go(`/orgs/${orgId}/billing/checkout`, { plan: p.id, interval }, p.id)}
              >
                {busy === p.id ? 'Redirecting…' : `Choose ${p.name}`}
              </button>
            )}
          </div>
        ))}
      </div>
      <p className="small muted">One price per organisation, not per seat. Payments are processed securely by Stripe.</p>

      {current !== 'pro' && addons.length > 0 && (
        <div className="card">
          <h2 style={{ marginTop: 0 }}>One-off unlocks for a single event</h2>
          <p className="small muted" style={{ marginTop: 0 }}>
            Running one bigger event? Open it from <Link to={`/app/${orgId}`}>Events</Link> and choose Unlocks on its page. You pay once, for that event only.
          </p>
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

      {purchases.length > 0 && (
        <div className="card">
          <h2 style={{ marginTop: 0 }}>What you have bought</h2>
          <table className="table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Event</th>
                <th>Unlock</th>
                <th>Paid</th>
              </tr>
            </thead>
            <tbody>
              {purchases.map((p) => (
                <tr key={p.id}>
                  <td>{p.paidAt ? new Date(p.paidAt).toLocaleDateString() : ''}</td>
                  <td><Link to={`/e/${p.eventCode}`}>{p.eventTitle}</Link></td>
                  <td>{p.quantity > 1 ? `${p.name} ×${p.quantity}` : p.name}</td>
                  <td>{pounds(p.amountPence)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="small muted">Receipts are emailed by Stripe.</p>
        </div>
      )}
    </div>
  );
}
