import { pulse } from '../pulse';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { api, type Meeting } from '../api';
import { useOrg } from './AppShell';
import { findVenueDef, tryVenueUrl, useOwnVenues, VenuePicker } from './VenuePicker';

interface ExhibitorRow {
  slot: string;
  name: string;
  color: string;
  staff: string;
}

function toLocalInput(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const emails = (s: string) => s.split(/[\s,;]+/).map((x) => x.trim()).filter(Boolean);

function timeZones(current: string): string[] {
  let all: string[] = [];
  try {
    all = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') ?? [];
  } catch {
    /* older browser */
  }
  const common = ['Europe/London', 'Europe/Dublin', 'Europe/Paris', 'Europe/Berlin', 'America/New_York', 'America/Chicago', 'America/Los_Angeles', 'Asia/Singapore', 'Australia/Sydney', 'UTC'];
  return [...new Set([current, ...common, ...all])];
}

/** Shrink a photo to a sensible cover size in the browser before uploading. */
async function toCoverJpeg(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1600 / bitmap.width);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not read that image'))), 'image/jpeg', 0.85));
}

/**
 * Create or edit an event: when it is, its public page (cover, description,
 * capacity, registration questions), who has which role, and venue settings.
 */
export function ScheduleModal({ orgId, meeting, onClose, onCreated }: { orgId: string; meeting?: Meeting; onClose: () => void; onCreated: (m: Meeting) => void }) {
  const editing = Boolean(meeting);
  const { details } = useOrg();
  const planCap = details.limits.delegatesPerEvent;
  const defaultStart = useMemo(() => {
    if (meeting?.scheduledStart) return toLocalInput(new Date(meeting.scheduledStart));
    const d = new Date();
    d.setHours(d.getHours() + 1, 0, 0, 0);
    return toLocalInput(d);
  }, [meeting]);
  const viewerTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const [form, setForm] = useState({
    title: meeting?.title ?? '',
    description: meeting?.description ?? '',
    start: defaultStart,
    durationMinutes: meeting?.durationMinutes ?? 60,
    timeZone: meeting?.timeZone ?? viewerTz,
    capacity: meeting?.capacity ? String(meeting.capacity) : '',
    registrationOpen: meeting?.registrationOpen ?? true,
    questions: [...(meeting?.questions ?? []), '', '', ''].slice(0, 3),
    allowGuests: meeting?.allowGuests ?? true,
    waitingRoom: meeting?.waitingRoom ?? false,
    muteOnEntry: meeting?.muteOnEntry ?? false,
    presenters: (meeting?.presenterEmails ?? []).join(', '),
    cohosts: (meeting?.cohostEmails ?? []).join(', '),
    sponsors: (meeting?.sponsorEmails ?? []).join(', '),
    venueId: meeting?.venueId ?? 'atrium',
    interestTags: (meeting?.interestTags ?? []).join(', '),
  });
  const [cover, setCover] = useState<{ file: File; preview: string } | null>(null);
  const [coverUrl, setCoverUrl] = useState(meeting?.coverUrl ?? null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<'basics' | 'page' | 'people'>('basics');
  const fileRef = useRef<HTMLInputElement>(null);
  const zones = useMemo(() => timeZones(form.timeZone), [form.timeZone]);
  const { own } = useOwnVenues(orgId);
  const venue = findVenueDef(form.venueId, own);
  const boothSlots = venue.booths ?? [];
  // Exhibitors: one row per booth slot in the venue; an empty name leaves the booth free.
  const [exhibitors, setExhibitors] = useState<Record<string, ExhibitorRow>>({});
  const [exhibitorsLoaded, setExhibitorsLoaded] = useState(!editing);
  const [exhibitorsTouched, setExhibitorsTouched] = useState(false);
  useEffect(() => {
    if (!editing) return;
    api<{ exhibitors: Array<{ slot: string; name: string; color: string; staffEmails?: string[] }> }>(`/meetings/${meeting!.code}/exhibitors`)
      .then(({ exhibitors: list }) => setExhibitors(Object.fromEntries(list.map((x) => [x.slot, { slot: x.slot, name: x.name, color: x.color, staff: (x.staffEmails ?? []).join(', ') }]))))
      .catch(() => {})
      .finally(() => setExhibitorsLoaded(true));
  }, [editing, meeting]);
  const setExhibitor = (slot: string, patch: Partial<ExhibitorRow>) => {
    setExhibitorsTouched(true);
    setExhibitors((all) => ({ ...all, [slot]: { slot, name: '', color: '#5b6170', staff: '', ...all[slot], ...patch } }));
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const body = {
        title: form.title,
        description: form.description || null,
        scheduledStart: new Date(form.start).toISOString(),
        durationMinutes: form.durationMinutes,
        timeZone: form.timeZone,
        capacity: form.capacity ? Number(form.capacity) : null,
        registrationOpen: form.registrationOpen,
        questions: form.questions.map((q) => q.trim()).filter(Boolean),
        allowGuests: form.allowGuests,
        waitingRoom: form.waitingRoom,
        muteOnEntry: form.muteOnEntry,
        presenterEmails: emails(form.presenters),
        cohostEmails: emails(form.cohosts),
        sponsorEmails: emails(form.sponsors),
        venueId: form.venueId,
        interestTags: [...new Set(form.interestTags.split(',').map((t) => t.trim().slice(0, 30)).filter(Boolean))].slice(0, 20),
      };
      const { meeting: saved } = editing
        ? await api<{ meeting: Meeting }>(`/meetings/${meeting!.code}`, { method: 'PATCH', body })
        : await api<{ meeting: Meeting }>(`/orgs/${orgId}/meetings`, { body });
      if (!editing) pulse('event_created');
      if (cover) {
        const blob = await toCoverJpeg(cover.file);
        const res = await fetch(`/api/meetings/${saved.code}/cover`, { method: 'PUT', headers: { 'content-type': 'image/jpeg' }, body: blob });
        if (!res.ok) throw new Error((await res.json().catch(() => null))?.error?.message ?? 'The cover image could not be uploaded');
      } else if (editing && !coverUrl && meeting!.coverUrl) {
        await api(`/meetings/${saved.code}/cover`, { method: 'DELETE' });
      }
      if (exhibitorsTouched && exhibitorsLoaded) {
        const list = boothSlots
          .map((b) => exhibitors[b.id])
          .filter((x): x is ExhibitorRow => Boolean(x?.name.trim()))
          .map((x) => ({ slot: x.slot, name: x.name.trim(), color: x.color, staffEmails: emails(x.staff) }));
        await api(`/meetings/${saved.code}/exhibitors`, { method: 'PUT', body: { exhibitors: list } });
      }
      onCreated(saved);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const shownCover = cover?.preview ?? coverUrl;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <form className="card modal modal-wide stack" onClick={(e) => e.stopPropagation()} onSubmit={submit} aria-label={editing ? 'Edit event' : 'Schedule an event'}>
        <h2 style={{ margin: 0 }}>{editing ? 'Edit event' : 'Schedule an event'}</h2>
        <div className="studio-tabs" role="tablist">
          {(['basics', 'page', 'people'] as const).map((t) => (
            <button key={t} type="button" role="tab" aria-selected={tab === t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>
              {t === 'basics' ? 'When & where' : t === 'page' ? 'Event page' : 'People & roles'}
            </button>
          ))}
        </div>
        {error && <div className="error">{error}</div>}

        <div className="stack" hidden={tab !== 'basics'}>
          <label>Title<input required maxLength={200} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Founders drinks, Product launch keynote…" /></label>
          <div className="row" style={{ flexWrap: 'wrap' }}>
            <label style={{ flex: '2 1 200px' }}>Starts<input type="datetime-local" required value={form.start} onChange={(e) => setForm({ ...form, start: e.target.value })} /></label>
            <label style={{ flex: '1 1 110px' }}>
              Length
              <select value={form.durationMinutes} onChange={(e) => setForm({ ...form, durationMinutes: Number(e.target.value) })}>
                {[15, 30, 45, 60, 90, 120, 180, 240, 480].map((m) => <option key={m} value={m}>{m < 60 ? `${m} min` : `${m / 60} h`}</option>)}
              </select>
            </label>
          </div>
          <label>
            Time zone <span className="small muted">(the start time above is your computer’s time; attendees see their own)</span>
            <select value={form.timeZone} onChange={(e) => setForm({ ...form, timeZone: e.target.value })}>
              {zones.map((z) => <option key={z} value={z}>{z.replace(/_/g, ' ')}</option>)}
            </select>
          </label>
          <div className="stack" style={{ gap: '0.4rem' }}>
            <span className="small" style={{ fontWeight: 500 }}>Venue</span>
            <VenuePicker value={form.venueId} onChange={(venueId) => setForm({ ...form, venueId })} features={details.plan.features} planName={details.plan.name} own={own} orgId={orgId} />
            <a className="small" href={tryVenueUrl(orgId, form.venueId)} target="_blank" rel="noreferrer">Walk around it first</a>
          </div>
          <label>
            Interest tags for Wingmate <span className="small muted">(comma separated, up to 20; delegates pick five and get matched on them)</span>
            <input value={form.interestTags} onChange={(e) => setForm({ ...form, interestTags: e.target.value })} placeholder="AI, Climate tech, Fundraising, Hiring, Design" />
          </label>
          <label className="check"><input type="checkbox" checked={form.allowGuests} onChange={(e) => setForm({ ...form, allowGuests: e.target.checked })} />Guests can walk in without an account</label>
          <label className="check"><input type="checkbox" checked={form.waitingRoom} onChange={(e) => setForm({ ...form, waitingRoom: e.target.checked })} />Queue at the door for people outside the team</label>
          <label className="check"><input type="checkbox" checked={form.muteOnEntry} onChange={(e) => setForm({ ...form, muteOnEntry: e.target.checked })} />Mute people when they arrive</label>
        </div>

        <div className="stack" hidden={tab !== 'page'}>
          <div className="cover-picker" style={shownCover ? { backgroundImage: `url(${shownCover})` } : undefined}>
            {!shownCover && <span className="muted small">No cover yet: we’ll make a colourful one.</span>}
            <div className="row">
              <button type="button" className="btn btn-sm" onClick={() => fileRef.current?.click()}>{shownCover ? 'Change cover' : 'Add a cover image'}</button>
              {shownCover && <button type="button" className="btn btn-sm" onClick={() => { setCover(null); setCoverUrl(null); }}>Remove</button>}
            </div>
            <input
              ref={fileRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) setCover({ file: f, preview: URL.createObjectURL(f) });
              }}
            />
          </div>
          <label>Description<textarea rows={4} maxLength={5000} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="What will happen, who it’s for, what to bring (a mug of tea?)" /></label>
          <div className="row" style={{ flexWrap: 'wrap', alignItems: 'flex-end' }}>
            <label style={{ flex: '1 1 140px' }}>
              Places <span className="small muted">(blank = {planCap === null ? 'no limit' : `up to ${planCap}`})</span>
              <input type="number" min={1} max={100000} value={form.capacity} onChange={(e) => setForm({ ...form, capacity: e.target.value })} />
              {planCap !== null && Number(form.capacity) > planCap && (
                <span className="small muted capacity-hint">
                  Your {details.plan.name} plan has {planCap} places per event. After saving, use Unlocks on the event page to add more for this event.
                </span>
              )}
            </label>
            <label className="check" style={{ flex: '2 1 200px' }}><input type="checkbox" checked={form.registrationOpen} onChange={(e) => setForm({ ...form, registrationOpen: e.target.checked })} />Registration open on the event page</label>
          </div>
          <div className="stack" style={{ gap: '0.4rem' }}>
            <span className="small" style={{ fontWeight: 500 }}>Questions for people who register <span className="muted">(optional, up to 3)</span></span>
            {form.questions.map((q, i) => (
              <input key={i} aria-label={`Question ${i + 1}`} maxLength={200} value={q} placeholder={['What do you do?', 'What would you like to get out of it?', 'Any access needs?'][i]} onChange={(e) => setForm({ ...form, questions: form.questions.map((x, j) => (j === i ? e.target.value : x)) })} />
            ))}
          </div>
        </div>

        <div className="stack" hidden={tab !== 'people'}>
          <p className="small muted" style={{ margin: 0 }}>By email. People get their role when they join signed in with that address.</p>
          <label>
            Co-hosts <span className="small muted">(the host’s controls: mute, remove, mic, groups)</span>
            <input value={form.cohosts} onChange={(e) => setForm({ ...form, cohosts: e.target.value })} placeholder="colleague@example.com" />
          </label>
          <label>
            Speakers <span className="small muted">(when set, only speakers and hosts can go up on stage)</span>
            <input value={form.presenters} onChange={(e) => setForm({ ...form, presenters: e.target.value })} placeholder="speaker@example.com, panelist@example.com" />
          </label>
          <label>
            Sponsor staff <span className="small muted">(a sponsor badge in the People list)</span>
            <input value={form.sponsors} onChange={(e) => setForm({ ...form, sponsors: e.target.value })} placeholder="booth@sponsor.com" />
          </label>
          {boothSlots.length > 0 && (
            <div className="stack" style={{ gap: '0.4rem' }}>
              <span className="small" style={{ fontWeight: 500 }}>
                Exhibitor booths <span className="muted">({venue.name} has {boothSlots.length}. Staff run their booth’s TV and 3D models when they stand in it.)</span>
              </span>
              {!exhibitorsLoaded ? (
                <span className="small muted">Loading…</span>
              ) : (
                boothSlots.map((b, i) => {
                  const x = exhibitors[b.id];
                  return (
                    <div key={b.id} className="exhibitor-row">
                      <span className="small muted">Booth {i + 1}</span>
                      <input aria-label={`Booth ${i + 1} company`} value={x?.name ?? ''} onChange={(e) => setExhibitor(b.id, { name: e.target.value })} placeholder="Company (empty = free booth)" maxLength={60} />
                      <input aria-label={`Booth ${i + 1} colour`} type="color" value={x?.color ?? '#5b6170'} onChange={(e) => setExhibitor(b.id, { color: e.target.value })} />
                      <input aria-label={`Booth ${i + 1} staff`} value={x?.staff ?? ''} onChange={(e) => setExhibitor(b.id, { staff: e.target.value })} placeholder="Staff emails" />
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>

        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : editing ? 'Save changes' : 'Schedule'}</button>
        </div>
      </form>
    </div>
  );
}
