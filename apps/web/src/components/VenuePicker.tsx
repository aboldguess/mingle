import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, type SavedVenue } from '../api';
import { compileBlueprint } from '../world/venues/blueprint';
import { getVenueDef, VENUES } from '../world/venues';
import type { VenueDef } from '../world/venues/types';

const KIND_FILL = { networking: '#e4d8c2', expo: '#f3b6cb', hall: '#5d6475', breakout: '#9fcad6' } as const;

/** A little top-down floor plan of a venue, drawn from its data. */
export function FloorPlan({ venue }: { venue: VenueDef }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    const ctx = c?.getContext('2d');
    if (!c || !ctx) return;
    const rooms = venue.rooms;
    const minX = Math.min(...rooms.map((r) => r.rect.minX));
    const maxX = Math.max(...rooms.map((r) => r.rect.maxX));
    const minZ = Math.min(...rooms.map((r) => r.rect.minZ));
    const maxZ = Math.max(...rooms.map((r) => r.rect.maxZ));
    const pad = 6;
    const s = Math.min((c.width - pad * 2) / (maxX - minX), (c.height - pad * 2) / (maxZ - minZ));
    const ox = (c.width - (maxX - minX) * s) / 2;
    const oz = (c.height - (maxZ - minZ) * s) / 2;
    const rect = (r: { minX: number; maxX: number; minZ: number; maxZ: number }) => [ox + (r.minX - minX) * s, oz + (r.minZ - minZ) * s, (r.maxX - r.minX) * s, (r.maxZ - r.minZ) * s] as const;
    ctx.clearRect(0, 0, c.width, c.height);
    const area = (r: VenueDef['rooms'][number]) => (r.rect.maxX - r.rect.minX) * (r.rect.maxZ - r.rect.minZ);
    for (const r of [...rooms].sort((a, b) => area(b) - area(a))) {
      ctx.fillStyle = KIND_FILL[r.kind];
      ctx.fillRect(...rect(r.rect));
      ctx.strokeStyle = 'rgba(0,0,0,0.25)';
      ctx.strokeRect(...rect(r.rect));
      if (r.stage) {
        ctx.fillStyle = '#e8dcc0';
        ctx.fillRect(...rect(r.stage.rect));
      }
    }
    ctx.fillStyle = '#ff6fa3';
    for (const b of venue.booths ?? []) {
      const half = { S: 1.5, M: 2, L: 3 }[b.size];
      ctx.fillRect(...rect({ minX: b.x - half, maxX: b.x + half, minZ: b.z - half, maxZ: b.z + half }));
    }
  }, [venue]);
  return <canvas ref={ref} width={220} height={130} className="venue-plan" aria-hidden />;
}

/** The plan feature a venue needs, or null if every plan has it (mirrors the server). */
export function venueFeature(v: VenueDef): string | null {
  if (v.id.startsWith('v_')) return 'venueBuilder';
  return v.tier === 'standard' ? 'allVenues' : v.tier === 'premium' ? 'premiumVenues' : null;
}

/** The venues this organisation made in the builder. Empty while loading, or if they can't be fetched. */
export function useOwnVenues(orgId: string): { own: VenueDef[]; loaded: boolean } {
  const [saved, setSaved] = useState<SavedVenue[] | null>(null);
  useEffect(() => {
    let live = true;
    api<{ venues: SavedVenue[] }>(`/orgs/${orgId}/venues`)
      .then((r) => live && setSaved(r.venues))
      .catch(() => live && setSaved([]));
    return () => {
      live = false;
    };
  }, [orgId]);
  const own = useMemo(
    () =>
      (saved ?? []).flatMap((v) => {
        try {
          return [compileBlueprint(v.blueprint, { id: v.id })];
        } catch {
          return [];
        }
      }),
    [saved],
  );
  return { own, loaded: saved !== null };
}

/** A venue by id, from the organisation's own or the catalogue. */
export const findVenueDef = (id: string, own: VenueDef[]): VenueDef => own.find((v) => v.id === id) ?? getVenueDef(id);

/** Where to try a venue out before using it. */
export const tryVenueUrl = (orgId: string, id: string) => (id.startsWith('v_') ? `/app/${orgId}/venues/${id}` : `/play?venue=${id}`);

/**
 * Choose the venue for an event: the organisation's own first, then the
 * catalogue. Venues the plan doesn't include stay choosable (an Event Pass can
 * unlock them); the server has the last word.
 */
export function VenuePicker({ value, onChange, features, planName, own, orgId }: { value: string; onChange: (id: string) => void; features: string[]; planName: string; own: VenueDef[]; orgId: string }) {
  return (
    <div className="venue-picker" role="radiogroup" aria-label="Venue">
      {[...own, ...VENUES].map((v) => {
        const mine = v.id.startsWith('v_');
        const need = venueFeature(v);
        const locked = need !== null && !features.includes(need);
        const rooms = v.rooms;
        const halls = rooms.filter((r) => r.kind === 'hall').length;
        const breakouts = rooms.filter((r) => r.kind === 'breakout').length;
        const nets = rooms.filter((r) => r.kind === 'networking').length;
        const booths = v.booths?.length ?? 0;
        return (
          <button type="button" role="radio" aria-checked={value === v.id} key={v.id} className={`venue-card ${value === v.id ? 'on' : ''}`} onClick={() => onChange(v.id)}>
            <FloorPlan venue={v} />
            <span className="venue-name">
              {v.name} {mine ? <span className="chip-mini chip-own">Yours</span> : v.tier === 'premium' && <span className="chip-mini">Premium</span>}
            </span>
            <span className="small muted">{mine ? `About ${v.delegates.max} people` : `${v.tagline} · ${v.delegates.min} to ${v.delegates.max} people`}</span>
            <span className="small">
              {halls} stage · {breakouts} breakout {breakouts === 1 ? 'room' : 'rooms'} · {nets} networking {nets === 1 ? 'area' : 'areas'}
              {booths > 0 && ` · ${booths} booths`}
            </span>
            {locked && <span className="small muted locked-tool">🔒 {mine ? 'Pro, or an Event Pass for this event' : v.tier === 'premium' ? 'Pro, or an unlock for this event' : `Host, or an Event Pass (you’re on ${planName})`}</span>}
          </button>
        );
      })}
      <Link className="venue-card venue-card-new" to={`/app/${orgId}/venues/new`}>
        <span className="venue-name">Build your own</span>
        <span className="small muted">Lay out rooms, furniture and your branding, then walk round it.</span>
      </Link>
    </div>
  );
}
