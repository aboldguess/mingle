import { pulse } from '../pulse';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, pounds, type Meeting, type OrgDetails, type PlansResponse } from '../api';
import { VENUES } from '../world/venues';
import { findVenueDef, tryVenueUrl, useOwnVenues, venueFeature, VenuePicker } from './VenuePicker';

const LAST_VENUE_KEY = 'mingle.lastVenue';

function lastVenue(): string {
  try {
    const id = localStorage.getItem(LAST_VENUE_KEY);
    if (id && (VENUES.some((v) => v.id === id) || id.startsWith('v_'))) return id;
  } catch {
    // Private mode: just start in The Atrium.
  }
  return 'atrium';
}

/**
 * "Open a venue now": pick a venue and walk straight in. A venue the plan
 * doesn't include gets a quiet upgrade prompt: unlock it for this one event
 * (the event opens in The Atrium and moves once Stripe says it's paid), or see
 * the plans. Free venues always open.
 */
export function OpenVenueModal({ details, start, onClose }: { details: OrgDetails; /** Venue to have picked already. */ start?: string; onClose: () => void }) {
  const navigate = useNavigate();
  const orgId = details.org.id;
  const [venueId, setVenueId] = useState(() => start ?? lastVenue());
  const { own, loaded } = useOwnVenues(orgId);
  // A remembered venue that has since been deleted.
  useEffect(() => {
    if (loaded && venueId.startsWith('v_') && !own.some((v) => v.id === venueId)) setVenueId('atrium');
  }, [loaded, own, venueId]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const venue = findVenueDef(venueId, own);
  const mine = venueId.startsWith('v_');
  const need = venueFeature(venue);
  const locked = need !== null && !details.plan.features.includes(need);
  const canSeePlans = details.role !== 'member';
  // The one-off unlock's price, from the server so it never drifts from what Stripe charges.
  const [unlockPrice, setUnlockPrice] = useState<string | null>(null);
  useEffect(() => {
    if (!details.billingEnabled) return;
    api<PlansResponse>('/plans')
      .then((r) => {
        const a = r.addons.find((x) => x.id === 'premium_venue');
        if (a?.available) setUnlockPrice(pounds(a.pricePence));
      })
      .catch(() => undefined);
  }, [details.billingEnabled]);

  const create = async (inVenue: string) => {
    const { meeting } = await api<{ meeting: Meeting }>(`/orgs/${orgId}/meetings`, { body: { title: `${details.org.name} mixer`, venueId: inVenue } });
    pulse('event_created');
    try {
      localStorage.setItem(LAST_VENUE_KEY, venueId);
    } catch {
      // Not remembering the pick is fine.
    }
    return meeting;
  };

  const open = async () => {
    setBusy(true);
    setError(null);
    try {
      const meeting = await create(venueId);
      navigate(`/m/${meeting.code}`);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  /** Make the event in The Atrium, then buy the Premium venue unlock that moves it to the chosen venue. */
  const unlock = async () => {
    setBusy(true);
    setError(null);
    try {
      const meeting = await create('atrium');
      const { url } = await api<{ url: string }>(`/meetings/${meeting.code}/addons/checkout`, { body: { addon: 'premium_venue', venueId } });
      window.location.href = url;
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="card modal modal-wide stack open-venue" role="dialog" aria-label="Pick a venue" onClick={(e) => e.stopPropagation()}>
        <h2 style={{ margin: 0 }}>Pick a venue</h2>
        <p className="small muted" style={{ margin: 0 }}>
          Your event opens straight away. Copy the invite link once you’re inside.
        </p>
        {error && <div className="error">{error}</div>}
        <VenuePicker value={venueId} onChange={setVenueId} features={details.plan.features} planName={details.plan.name} own={own} orgId={orgId} />
        <a className="small" href={tryVenueUrl(orgId, venueId)} target="_blank" rel="noreferrer">
          {mine ? `Look at ${venue.name} in the builder first` : `Walk around ${venue.name} first (opens a solo demo)`}
        </a>
        <div className="open-venue-footer stack">
          {locked && (
            <div className="upgrade-note small" role="note">
              <strong>{venue.name}</strong>{' '}
              {mine ? 'is one of your own venues. Holding events in them comes with Pro, or an Event Pass.' : venue.tier === 'premium' ? 'is a premium venue. It comes with Pro or an Event Pass.' : `comes with the Host plan or an Event Pass. You’re on ${details.plan.name}.`}{' '}
              {unlockPrice && !mine ? `Or unlock it for just this event for ${unlockPrice}.` : ''}
              {canSeePlans && (
                <>
                  {' '}
                  <a href={`/app/${orgId}/billing`}>See plans</a>
                </>
              )}
            </div>
          )}
          <div className="row" style={{ justifyContent: 'flex-end', flexWrap: 'wrap' }}>
            <button type="button" className="btn" onClick={onClose}>
              Cancel
            </button>
            {locked ? (
              unlockPrice && !mine ? (
                <button type="button" className="btn btn-primary" disabled={busy} onClick={unlock}>
                  {busy ? 'Opening checkout…' : `Unlock ${venue.name} · ${unlockPrice}`}
                </button>
              ) : (
                <button type="button" className="btn btn-primary" disabled>
                  {venue.name} needs an upgrade
                </button>
              )
            ) : (
              <button type="button" className="btn btn-primary" disabled={busy || (mine && !loaded)} onClick={open}>
                {busy ? 'Opening…' : `Open ${venue.name}`}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
