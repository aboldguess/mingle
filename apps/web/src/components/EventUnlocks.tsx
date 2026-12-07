import { useCallback, useEffect, useState } from 'react';
import { api, limitText, pounds, type EventEntitlementsInfo } from '../api';

/**
 * The organiser's quiet "what this event has, and what you could add" card on
 * the event page. Shown only to the organiser; attendees never see it. Nothing
 * is pre-selected, there are no pop-ups, and buying is one click to Stripe.
 */
export function EventUnlocks({ code, justPaid }: { code: string; justPaid: boolean }) {
  const [info, setInfo] = useState<EventEntitlementsInfo | null>(null);
  const [open, setOpen] = useState(justPaid);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    api<EventEntitlementsInfo>(`/meetings/${code}/entitlements`)
      .then(setInfo)
      .catch(() => setInfo(null)); // co-hosts and attendees: nothing to show
  }, [code]);

  useEffect(() => {
    load();
    // Stripe sends people back before its confirmation may have landed.
    if (justPaid) {
      const t = setTimeout(load, 2500);
      return () => clearTimeout(t);
    }
  }, [load, justPaid]);

  if (!info) return null;
  const { entitlements: ent } = info;
  const label = ent.pass ? `${info.plan.name} plan + Event Pass` : `${info.plan.name} plan`;

  const buy = async (addon: string) => {
    setBusy(addon);
    setError(null);
    try {
      const { url } = await api<{ url: string }>(`/meetings/${code}/addons/checkout`, { body: { addon } });
      window.location.href = url;
    } catch (e) {
      setError((e as Error).message);
      setBusy(null);
    }
  };

  return (
    <section className="card stack unlocks">
      {justPaid && <div className="notice">Thanks! Your unlock is being applied to this event.</div>}
      <div className="row spread">
        <div>
          <div className="small muted">This event · {label}</div>
          <div>
            <strong>{limitText(info.capacity)}</strong> delegates · <strong>{limitText(ent.limits.breakoutRooms)}</strong> breakout rooms
            {ent.features.includes('branding') && <> · your branding</>}
          </div>
          <div className="small muted">{info.registrations} registered so far. Nobody is ever removed once they are inside.</div>
        </div>
        {info.offers.length > 0 && (
          <button className="btn btn-sm" onClick={() => setOpen(!open)} aria-expanded={open}>
            {open ? 'Hide unlocks' : 'Unlocks'}
          </button>
        )}
      </div>
      {info.bought.length > 0 && (
        <div className="small">
          Unlocked for this event: {info.bought.map((b) => (b.quantity > 1 ? `${b.name} ×${b.quantity}` : b.name)).join(', ')}
        </div>
      )}
      {open && info.offers.length > 0 && (
        <>
          {error && <div className="error">{error}</div>}
          {!info.billingEnabled && <div className="small muted">Payments are not set up on this server yet.</div>}
          <ul className="addon-list">
            {info.offers.map((a) => {
              const owned = !a.stackable && info.bought.some((b) => b.addon === a.id);
              return (
                <li key={a.id} className="addon-row">
                  <div>
                    <strong>{a.name}</strong> <span className="muted">{pounds(a.pricePence)}</span>
                    <div className="small muted">{a.description}</div>
                  </div>
                  {owned ? (
                    <span className="badge">Unlocked</span>
                  ) : !a.available ? (
                    <span className="small muted">Coming soon</span>
                  ) : (
                    <button className="btn btn-sm" disabled={busy !== null || !info.billingEnabled} onClick={() => buy(a.id)}>
                      {busy === a.id ? 'Opening…' : 'Unlock'}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
          <p className="small muted" style={{ margin: 0 }}>One payment, for this event only. Host and Pro plans include more every time.</p>
        </>
      )}
    </section>
  );
}
