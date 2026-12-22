import { pulse } from '../pulse';
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, ApiError, type SavedVenue } from '../api';
import { Builder } from '../builder/Builder';
import '../builder/builder.css';
import { useVenuePictures } from '../builder/pictures';
import { decodeVenue, type Draft, dropDraft, encodeVenue, loadDrafts, saveDraft } from '../builder/share';
import { Logo } from '../components/Logo';
import { useSession } from '../session';
import type { Blueprint } from '../world/venues/blueprint';
import { STARTERS } from '../world/venues/starters';
import { ModelPicture } from './Venues';

const localId = () => `d${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** What's on the table: where it came from decides where Save puts it. */
interface Job {
  /** Remounts the builder when a different venue is opened. */
  key: string;
  draftId: string;
  blueprint: Blueprint;
  saved?: { id: string; version: number };
  opening?: { text: string; action?: { label: string; run: () => void } };
}

type Ask = { kind: 'share'; link: string } | { kind: 'account' } | { kind: 'pro'; orgId: string } | { kind: 'clash' } | { kind: 'org'; then: (orgId: string) => void } | null;

/**
 * The venue builder. /build needs no account: the venue stays in the browser
 * and can be shared as a link. Inside an organisation it saves there.
 */
export function BuildPage() {
  const { orgId, venueId } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { me } = useSession();
  const [job, setJob] = useState<Job | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [status, setStatus] = useState('');
  const [saving, setSaving] = useState(false);
  const [ask, setAsk] = useState<Ask>(null);
  const saved = useRef<Job['saved']>(undefined);
  const latest = useRef<Blueprint | null>(null);
  const jobRef = useRef(job);
  jobRef.current = job;

  const open = useCallback((j: Job) => {
    saved.current = j.saved;
    latest.current = j.blueprint;
    setStatus('');
    setJob(j);
  }, []);
  const openDraft = useCallback((d: Draft) => open({ key: d.id, draftId: d.id, blueprint: d.blueprint }), [open]);

  /** Open a venue from the organisation, with anything unsaved from last time. */
  const openSaved = useCallback(
    async (org: string, id: string, fresh = false) => {
      const { venue } = await api<{ venue: SavedVenue }>(`/orgs/${org}/venues/${id}`);
      const at = { id, version: venue.version };
      const mine = loadDrafts().find((d) => d.id === id);
      const asSaved: Job = { key: `${id}-${venue.version}-${Date.now()}`, draftId: id, blueprint: venue.blueprint, saved: at };
      if (mine && !fresh && JSON.stringify(mine.blueprint) !== JSON.stringify(venue.blueprint)) {
        if (mine.version === venue.version) {
          open({
            ...asSaved,
            blueprint: mine.blueprint,
            opening: { text: 'Your unsaved changes from last time are back.', action: { label: 'Discard them', run: () => (dropDraft(id), open({ ...asSaved, key: `${asSaved.key}-saved` })) } },
          });
          setStatus('Not saved yet');
          return;
        }
        // Someone saved a newer one since: open theirs, and keep this copy to one side.
        dropDraft(id);
        saveDraft({ id: localId(), at: mine.at, blueprint: { ...mine.blueprint, name: `${mine.blueprint.name} (my copy)`.slice(0, 60) } });
        open({ ...asSaved, opening: { text: 'This venue changed since you were last here. Your unsaved version is under Venues, on this device.' } });
        return;
      }
      if (fresh) dropDraft(id);
      open(asSaved);
    },
    [open],
  );

  // Work out what to open from the address.
  useEffect(() => pulse('build'), []);
  useEffect(() => {
    let live = true;
    (async () => {
      const shared = orgId ? null : await decodeVenue(location.hash);
      if (!live) return;
      if (shared?.ok) {
        const id = localId();
        open({ key: id, draftId: id, blueprint: shared.blueprint, opening: { text: `Here’s ${shared.blueprint.name}. Walk in, or make it your own: the original won’t change.` } });
      } else if (shared) setError(shared.error);
      else if (orgId && venueId && venueId !== 'new') await openSaved(orgId, venueId);
      else {
        const draft = loadDrafts().find((d) => d.id === params.get('draft'));
        const starter = STARTERS.find((s) => s.id === params.get('start'));
        const id = localId();
        if (draft) openDraft(draft);
        else if (starter) open({ key: id, draftId: id, blueprint: starter.build() });
      }
    })()
      .catch((e: Error) => live && setError(e.message))
      .finally(() => live && setReady(true));
    return () => {
      live = false;
    };
    // Only the address decides; the rest is stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orgId, venueId]);

  const change = useCallback((b: Blueprint) => {
    latest.current = b;
    const j = jobRef.current!;
    const kept = saveDraft({ id: j.draftId, at: Date.now(), blueprint: b, version: saved.current?.version });
    setStatus(kept ? (saved.current ? 'Not saved yet' : 'Kept on this device') : 'Not saved yet');
  }, []);

  const saveTo = async (org: string, b: Blueprint, asNew = false) => {
    setSaving(true);
    setAsk(null);
    try {
      const at = asNew ? undefined : saved.current;
      const { venue } = at
        ? await api<{ venue: SavedVenue }>(`/orgs/${org}/venues/${at.id}`, { method: 'PUT', body: { version: at.version, blueprint: b } })
        : await api<{ venue: SavedVenue }>(`/orgs/${org}/venues`, { body: { blueprint: b } });
      const j = jobRef.current!;
      dropDraft(j.draftId);
      saved.current = { id: venue.id, version: venue.version };
      j.draftId = venue.id;
      // Anything changed while the save was on its way is still only here.
      if (latest.current && latest.current !== b) {
        saveDraft({ id: venue.id, at: Date.now(), blueprint: latest.current, version: venue.version });
        setStatus('Not saved yet');
      } else setStatus('Saved');
      setHome({ org, id: venue.id });
      // The address follows quietly, without reloading what's on the table.
      window.history.replaceState(window.history.state, '', `/app/${org}/venues/${venue.id}`);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'plan_feature') setAsk({ kind: 'pro', orgId: org });
      else if (e instanceof ApiError && e.code === 'venue_changed') setAsk({ kind: 'clash' });
      else setStatus(`Couldn’t save: ${(e as Error).message}`);
    } finally {
      setSaving(false);
    }
  };
  const [home, setHome] = useState<{ org: string; id: string } | null>(null);
  const org = home?.org ?? orgId;
  const savedId = home?.id ?? (venueId !== 'new' ? venueId : undefined);

  const save = (b: Blueprint) => {
    if (saving) return;
    if (org) void saveTo(org, b);
    else {
      // Going to sign up or pick a plan must not lose it.
      saveDraft({ id: jobRef.current!.draftId, at: Date.now(), blueprint: b });
      if (!me) setAsk({ kind: 'account' });
      else if (me.orgs.length === 1) void saveTo(me.orgs[0]!.id, b);
      else setAsk({ kind: 'org', then: (id) => void saveTo(id, b) });
    }
  };

  const share = async (b: Blueprint) => {
    const link = `${location.origin}/build#${await encodeVenue(b)}`;
    setAsk({ kind: 'share', link });
  };

  const back = () => {
    if (org) navigate(`/app/${org}/venues`);
    else {
      window.history.replaceState(window.history.state, '', '/build');
      setJob(null);
    }
  };

  if (error)
    return (
      <div className="auth-wrap">
        <div className="card stack">
          <div className="error" role="alert">{error}</div>
          <Link className="btn" to={orgId ? `/app/${orgId}/venues` : '/build'} onClick={() => setError(null)}>{orgId ? 'Back to venues' : 'Start a new venue'}</Link>
        </div>
      </div>
    );
  if (!job) return ready ? <StartScreen orgId={orgId} onStart={(b) => { const id = localId(); open({ key: id, draftId: id, blueprint: b }); }} onDraft={openDraft} /> : <div className="world-loading">Laying out the mat…</div>;

  return (
    <Builder
      key={job.key}
      initial={job.blueprint}
      opening={job.opening ?? null}
      status={status}
      saving={saving}
      onChange={change}
      onSave={save}
      onShare={(b) => void share(b)}
      onBack={back}
      extra={org && savedId && status !== 'Not saved yet' ? <Link className="btn event-btn" to={`/app/${org}?open=${savedId}`}>Hold an event</Link> : null}
    >
      {ask?.kind === 'share' && <ShareDialog link={ask.link} hasLogo={Boolean(latest.current?.brand.logo)} onClose={() => setAsk(null)} />}
      {ask?.kind === 'account' && (
        <Dialog title="Save it to an account" onClose={() => setAsk(null)}>
          <p>Your venue is kept on this device. To hold events in it, make a free account and pick it up under Venues.</p>
          <div className="row">
            <Link className="btn btn-primary" to="/signup">Create an account</Link>
            <Link className="btn" to="/login?next=/app">Sign in</Link>
          </div>
        </Dialog>
      )}
      {ask?.kind === 'pro' && (
        <Dialog title="Saving venues comes with Pro" onClose={() => setAsk(null)}>
          <p>Your venue is safe on this device, and you can keep building, walking round and sharing it. Pro, or an Event Pass for a single event, lets you save it here and hold events in it.</p>
          <div className="row">
            <Link className="btn btn-primary" to={`/app/${ask.orgId}/billing`}>See plans</Link>
            <button type="button" className="btn" onClick={() => setAsk(null)}>Keep building</button>
          </div>
        </Dialog>
      )}
      {ask?.kind === 'org' && (
        <Dialog title="Which team is it for?" onClose={() => setAsk(null)}>
          <div className="stack">
            {(me?.orgs ?? []).map((o) => <button type="button" className="btn" key={o.id} onClick={() => ask.then(o.id)}>{o.name}</button>)}
          </div>
        </Dialog>
      )}
      {ask?.kind === 'clash' && org && savedId && (
        <Dialog title="Someone else saved this venue" onClose={() => setAsk(null)}>
          <p>A colleague saved changes while you were working. Save yours beside it as a separate venue, or drop yours and open theirs.</p>
          <div className="row">
            <button type="button" className="btn btn-primary" onClick={() => latest.current && void saveTo(org, { ...latest.current, name: `${latest.current.name} (copy)`.slice(0, 60) }, true)}>Save mine as a copy</button>
            <button
              type="button"
              className="btn"
              onClick={() => {
                setAsk(null);
                openSaved(org, savedId, true).catch((e: Error) => setError(e.message));
              }}
            >
              Open theirs
            </button>
          </div>
        </Dialog>
      )}
    </Builder>
  );
}

function StartScreen({ orgId, onStart, onDraft }: { orgId?: string; onStart: (b: Blueprint) => void; onDraft: (d: Draft) => void }) {
  const starters = useMemo(() => STARTERS.map((s) => ({ key: `start-${s.id}`, blueprint: s.build(), name: s.name, blurb: s.blurb })), []);
  const drafts = useMemo(() => loadDrafts().filter((d) => !d.id.startsWith('v_')), []);
  const shots = useMemo(() => [...starters, ...drafts.map((d) => ({ key: `${d.id}@${d.at}`, blueprint: d.blueprint }))], [starters, drafts]);
  const picture = useVenuePictures(shots);
  return (
    <div className="build-start">
      <header>
        <Logo to={orgId ? `/app/${orgId}` : '/'} />
        {orgId && <Link className="btn" to={`/app/${orgId}/venues`}>Back to venues</Link>}
      </header>
      <main>
        <h1>Build your own venue</h1>
        <p>Pick somewhere to start. You can move every wall, swap every chair and walk in whenever you like.</p>
        {drafts.length > 0 && (
          <>
            <h2>Carry on with</h2>
            <div className="model-cards">
              {drafts.map((d) => (
                <button type="button" className="model-card" key={d.id} onClick={() => onDraft(d)}>
                  <ModelPicture src={picture(`${d.id}@${d.at}`)} />
                  <span className="model-card-body"><strong>{d.blueprint.name}</strong><span className="small">On this device</span></span>
                </button>
              ))}
            </div>
            <h2>Or start fresh</h2>
          </>
        )}
        <div className="model-cards">
          {starters.map((s) => (
            <button type="button" className="model-card" key={s.key} onClick={() => onStart(s.blueprint)}>
              <ModelPicture src={picture(s.key)} />
              <span className="model-card-body"><strong>{s.name}</strong><span className="small">{s.blurb}</span></span>
            </button>
          ))}
        </div>
      </main>
    </div>
  );
}

function ShareDialog({ link, hasLogo, onClose }: { link: string; hasLogo: boolean; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      // Clipboard blocked: select it, so Ctrl+C works.
      ref.current?.select();
    }
  };
  return (
    <Dialog title="Share this venue" onClose={onClose}>
      <p>Anyone with the link can walk round it and make their own version. Yours won’t change.{hasLogo ? ' The link leaves your logo out.' : ''}</p>
      <div className="row share-row">
        <input ref={ref} readOnly value={link} aria-label="Link to this venue" onFocus={(e) => e.currentTarget.select()} />
        <button type="button" className="btn btn-primary" onClick={copy}>{copied ? 'Copied' : 'Copy link'}</button>
      </div>
    </Dialog>
  );
}

function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>('a, button, input')?.focus();
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('keydown', key);
      before?.focus?.();
    };
    // Once, as it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="card modal stack" role="dialog" aria-modal="true" aria-label={title} ref={ref} onClick={(e) => e.stopPropagation()}>
        <h2 style={{ margin: 0 }}>{title}</h2>
        {children}
      </div>
    </div>
  );
}
