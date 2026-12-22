import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, type SavedVenue } from '../api';
import { dropDraft, loadDrafts } from '../builder/share';
import { useVenuePictures } from '../builder/pictures';
import { useOrg } from '../components/AppShell';
import { comfortableFor } from '../world/venues/blueprint';

const ago = (iso: string | number) => {
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 2) return 'just now';
  if (mins < 60) return `${mins} minutes ago`;
  if (mins < 60 * 24) return `${Math.round(mins / 60)} hours ago`;
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
};

/** The organisation's own venues, made in the builder. */
export function VenuesPage() {
  const { details } = useOrg();
  const orgId = details.org.id;
  const [venues, setVenues] = useState<SavedVenue[] | null>(null);
  const [canSave, setCanSave] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [drafts, setDrafts] = useState(loadDrafts);

  const load = useCallback(async () => {
    const r = await api<{ venues: SavedVenue[]; canSave: boolean }>(`/orgs/${orgId}/venues`);
    setVenues(r.venues);
    setCanSave(r.canSave);
  }, [orgId]);
  useEffect(() => {
    load().catch((e: Error) => setError(e.message));
  }, [load]);

  const local = useMemo(() => drafts.filter((d) => !d.id.startsWith('v_')), [drafts]);
  const shots = useMemo(() => [...(venues ?? []).map((v) => ({ key: `${v.id}@${v.version}`, blueprint: v.blueprint })), ...local.map((d) => ({ key: `${d.id}@${d.at}`, blueprint: d.blueprint }))], [venues, local]);
  const picture = useVenuePictures(shots);

  const remove = async (v: SavedVenue) => {
    if (!confirm(`Delete ${v.name}? Events already set in it keep it.`)) return;
    try {
      await api(`/orgs/${orgId}/venues/${v.id}`, { method: 'DELETE' });
      dropDraft(v.id);
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <div className="stack">
      <div className="row spread">
        <h1 style={{ margin: 0 }}>Venues</h1>
        <Link className="btn btn-primary" to={`/app/${orgId}/venues/new`}>Build a venue</Link>
      </div>
      {error && <div className="error" role="alert">{error}</div>}
      {!canSave && (
        <p className="small muted" style={{ margin: 0 }}>
          Building and walking round is free for everyone. Saving venues here and holding events in them comes with Pro, or an Event Pass for one event.{' '}
          {details.role !== 'member' && <Link to={`/app/${orgId}/billing`}>See plans</Link>}
        </p>
      )}
      {venues === null && !error && <p className="muted">Loading…</p>}
      {venues?.length === 0 && (
        <div className="card venues-empty">
          <h2>Your place, your layout</h2>
          <p className="muted">Put rooms together on a model, choose the furniture, add your logo, then walk in and hold your event there.</p>
          <Link className="btn btn-primary" to={`/app/${orgId}/venues/new`}>Build your first venue</Link>
        </div>
      )}
      {venues && venues.length > 0 && (
        <div className="model-cards">
          {venues.map((v) => (
            <article className="model-card" key={v.id}>
              <Link to={`/app/${orgId}/venues/${v.id}`} aria-label={`Open ${v.name} in the builder`}>
                <ModelPicture src={picture(`${v.id}@${v.version}`)} />
              </Link>
              <div className="model-card-body">
                <h2>{v.name}</h2>
                <p className="small muted">About {comfortableFor(v.blueprint)} people. Saved {ago(v.updatedAt)}.</p>
                <div className="row">
                  <Link className="btn btn-sm btn-primary" to={`/app/${orgId}?open=${v.id}`}>Hold an event</Link>
                  <Link className="btn btn-sm" to={`/app/${orgId}/venues/${v.id}`}>Edit</Link>
                  <button type="button" className="btn btn-sm btn-danger" onClick={() => remove(v)}>Delete</button>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
      {local.length > 0 && (
        <>
          <h2 style={{ margin: 0 }}>Only on this device</h2>
          <div className="model-cards">
            {local.map((d) => (
              <article className="model-card" key={d.id}>
                <Link to={`/app/${orgId}/venues/new?draft=${d.id}`} aria-label={`Carry on with ${d.blueprint.name}`}>
                  <ModelPicture src={picture(`${d.id}@${d.at}`)} />
                </Link>
                <div className="model-card-body">
                  <h2>{d.blueprint.name}</h2>
                  <p className="small muted">Not saved to {details.org.name} yet. Changed {ago(d.at)}.</p>
                  <div className="row">
                    <Link className="btn btn-sm" to={`/app/${orgId}/venues/new?draft=${d.id}`}>Carry on</Link>
                    <button
                      type="button"
                      className="btn btn-sm btn-danger"
                      onClick={() => {
                        if (!confirm(`Delete ${d.blueprint.name} from this device?`)) return;
                        dropDraft(d.id);
                        setDrafts(loadDrafts());
                      }}
                    >
                      Delete
                    </button>
                  </div>
                </div>
              </article>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

export function ModelPicture({ src }: { src?: string }) {
  return <span className="model-picture">{src && <img src={src} alt="" />}</span>;
}
