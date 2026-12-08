import type { Rect, RoomDef, VenueDef } from './types';

/** Where you are: a room id, or 'stage' for the main hall's stage. */
export type Zone = string;
export type ZoneKind = 'networking' | 'expo' | 'hall' | 'stage' | 'breakout';

const inside = (r: Rect, x: number, z: number) => x > r.minX && x < r.maxX && z > r.minZ && z < r.maxZ;
const area = (r: Rect) => (r.maxX - r.minX) * (r.maxZ - r.minZ);

export interface VenueZones {
  hall: RoomDef;
  stage: { hall: string; rect: Rect; top: number; apron: Rect; presenterSpot: { x: number; y: number } };
  zoneAt(x: number, z: number, feetY: number): Zone;
  kindOf(zone: Zone | null | undefined): ZoneKind | null;
  labelOf(zone: Zone): string;
  plan: Rect;
}

/**
 * The pure geometry of a venue: which room a point is in, what kind of room
 * that is, and where the stage is. No meshes, so tests and the server-side
 * layout checks can use it.
 */
export function venueZones(def: VenueDef): VenueZones {
  const halls = def.rooms.filter((r) => r.stage);
  if (halls.length !== 1) throw new Error(`Venue ${def.id} needs exactly one main hall with a stage`);
  const hall = halls[0]!;
  const s = hall.stage!;
  const stage = {
    hall: hall.id,
    rect: s.rect,
    top: s.top,
    apron: s.apron,
    presenterSpot: { x: (s.podium.minX + s.podium.maxX) / 2, y: s.podium.minZ - 0.75 },
  };
  // Smallest rooms first, so a glass pod inside a lobby wins over the lobby.
  const byArea = [...def.rooms].sort((a, b) => area(a.rect) - area(b.rect));
  const zoneAt = (x: number, z: number, feetY: number): Zone => {
    for (const r of byArea) {
      if (!inside(r.rect, x, z)) continue;
      if (r.id === hall.id && feetY >= s.top - 0.15 && x >= s.rect.minX - 0.4 && x <= s.rect.maxX + 0.4 && z <= s.rect.maxZ + 0.4) return 'stage';
      return r.id;
    }
    return def.defaultZone;
  };
  const kindOf = (zone: Zone | null | undefined): ZoneKind | null => {
    if (!zone) return null;
    if (zone === 'stage') return 'stage';
    return def.rooms.find((r) => r.id === zone)?.kind ?? null;
  };
  const labelOf = (zone: Zone) => {
    if (zone === 'stage') return 'On stage';
    const r = def.rooms.find((x) => x.id === zone);
    if (!r) return def.name;
    return r.kind === 'breakout' ? `${r.label} · private` : r.label;
  };
  const plan = def.rooms.reduce<Rect>(
    (acc, r) => ({ minX: Math.min(acc.minX, r.rect.minX), maxX: Math.max(acc.maxX, r.rect.maxX), minZ: Math.min(acc.minZ, r.rect.minZ), maxZ: Math.max(acc.maxZ, r.rect.maxZ) }),
    { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity },
  );
  return { hall, stage, zoneAt, kindOf, labelOf, plan };
}
