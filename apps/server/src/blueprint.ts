/**
 * Venue blueprints: what the venue builder saves. A blueprint is a small,
 * bounded description (rooms on a one metre grid, furniture from a fixed
 * catalogue, a look and some branding). It is never code or meshes: the web
 * app's `compileBlueprint` turns it into a VenueDef, working out walls,
 * doorways, the stage and seating by itself.
 *
 * This file is the single source of truth for the format and its limits. The
 * web app imports it directly, so it must stay free of imports. See
 * docs/VENUE_BUILDER.md.
 */

export const BLUEPRINT_VERSION = 1;
/** The plot is a square this many metres on a side; rooms sit on whole metres inside it. */
export const PLOT = 80;
export const BLUEPRINT_LIMITS = { rooms: 16, items: 240, venuesPerOrg: 50, name: 60, label: 28, text: 24, brandName: 28, brandLine: 48, logoChars: 280_000 } as const;

export const THEME_IDS = ['daylight', 'midnight', 'sunset', 'lodge', 'orbital', 'garden'] as const;
export type ThemeId = (typeof THEME_IDS)[number];

export const FLOOR_IDS = ['tiles', 'carpet', 'boards', 'concrete', 'lawn', 'brand'] as const;
export type FloorId = (typeof FLOOR_IDS)[number];

export const WALL_IDS = ['solid', 'window', 'glass', 'rail'] as const;
export type WallId = (typeof WALL_IDS)[number];

/** hall: the one room with the stage. private: soundproof, with a whiteboard and a screen. */
export const ROOM_KINDS = ['hall', 'social', 'private', 'expo'] as const;
export type BpRoomKind = (typeof ROOM_KINDS)[number];

export const ROOM_MIN: Record<BpRoomKind, { w: number; d: number }> = {
  hall: { w: 12, d: 14 },
  social: { w: 5, d: 5 },
  private: { w: 4, d: 4 },
  expo: { w: 5, d: 5 },
};
export const ROOM_MAX = 40;

export interface ItemSpec {
  /** Footprint in metres at rotation 0, when it faces the bottom of the plan (+z). */
  w: number;
  d: number;
  /** Most of these in one venue, for the few that are heavy to draw. */
  max?: number;
  /** Has wording of its own. */
  text?: boolean;
  /** An exhibitor booth of this size. */
  booth?: 'S' | 'M' | 'L';
}

export const ITEMS = {
  chair: { w: 0.8, d: 0.8 },
  chairRow: { w: 5, d: 0.8 },
  armchair: { w: 1.2, d: 1.2 },
  couch: { w: 3, d: 1.2 },
  coffeeTable: { w: 1.6, d: 1 },
  highTable: { w: 1.3, d: 1.3 },
  roundTable: { w: 3.4, d: 3.4 },
  meetingTable: { w: 5, d: 3 },
  boardTable: { w: 9, d: 3 },
  desk: { w: 1.8, d: 1.8 },
  bar: { w: 6, d: 1.4, max: 6, text: true },
  coffeeCart: { w: 2.4, d: 0.8, max: 8 },
  plant: { w: 1, d: 1 },
  tree: { w: 2, d: 2 },
  divider: { w: 3, d: 0.3 },
  lamp: { w: 0.5, d: 0.5 },
  festoon: { w: 6, d: 0.3, max: 16 },
  firePit: { w: 1.8, d: 1.8, max: 4 },
  crate: { w: 1, d: 1 },
  arcade: { w: 1.2, d: 1.2, max: 16 },
  redButton: { w: 0.8, d: 0.8, max: 4 },
  mascot: { w: 3.4, d: 3.4, max: 1 },
  kiosk: { w: 1, d: 1, max: 6 },
  relay: { w: 3.8, d: 0.6, max: 8 },
  neon: { w: 4, d: 0.4, max: 16, text: true },
  sign: { w: 2.4, d: 0.4, max: 16, text: true },
  logo: { w: 4.4, d: 0.4, max: 8 },
  sponsor: { w: 4.4, d: 0.4, max: 8 },
  boothS: { w: 3, d: 3, max: 40, booth: 'S' },
  boothM: { w: 4, d: 4, max: 24, booth: 'M' },
  boothL: { w: 6, d: 6, max: 12, booth: 'L' },
} as const satisfies Record<string, ItemSpec>;
export type ItemType = keyof typeof ITEMS;

export function itemSpec(type: ItemType): ItemSpec {
  return ITEMS[type];
}

export interface BpRoom {
  id: string;
  kind: BpRoomKind;
  label: string;
  /** Top left corner on the plot, and size, in whole metres. */
  x: number;
  z: number;
  w: number;
  d: number;
  /** Left out: whatever suits the look. */
  floor?: FloorId;
  /** The outside walls. Left out: whatever suits the look. */
  wall?: WallId;
  /** hall only: rows of seats, or an open floor to furnish. */
  seating?: 'rows' | 'open';
}

export interface BpItem {
  id: string;
  type: ItemType;
  /** Centre, on a quarter metre grid. */
  x: number;
  z: number;
  /** Quarter turns: 0 faces the bottom of the plan, 1 the right, 2 the top (the stage), 3 the left. */
  rot: 0 | 1 | 2 | 3;
  color?: string;
  text?: string;
}

export type LinkMode = 'door' | 'open' | 'wall';

export interface Blueprint {
  v: 1;
  name: string;
  theme: ThemeId;
  brand: {
    name: string;
    line: string;
    color: string;
    /** A small PNG, JPEG or WebP as a data URL. */
    logo?: string;
  };
  rooms: BpRoom[];
  items: BpItem[];
  /** How rooms that touch are joined, where it differs from the default. Keyed by `linkKey`. */
  links: Record<string, LinkMode>;
  /** Where people arrive, and which way they face (as an item's rot). */
  spawn: { x: number; z: number; rot: 0 | 1 | 2 | 3 };
}

export function linkKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

export function roomsOverlap(a: BpRoom, b: BpRoom): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.z < b.z + b.d && b.z < a.z + a.d;
}

/** A venue's id as events store it: a catalogue id ("atrium"), or this for a saved one. */
const CUSTOM_RE = /^v_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export function isCustomVenueId(id: string | null | undefined): id is string {
  return typeof id === 'string' && CUSTOM_RE.test(id);
}

export type ParseResult = { ok: true; blueprint: Blueprint } | { ok: false; error: string };

class Bad extends Error {}

const ROOM_ID = /^r[0-9a-z]{1,8}$/;
const ITEM_ID = /^i[0-9a-z]{1,8}$/;
const HEX = /^#[0-9a-f]{6}$/i;
const LOGO = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/;
const MAGIC: Record<string, RegExp> = { png: /^iVBORw0KGgo/, jpeg: /^\/9j\//, webp: /^UklGR/ };

type Obj = Record<string, unknown>;
const obj = (v: unknown, what: string): Obj => {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new Bad(`${what} is missing`);
  return v as Obj;
};
const list = (v: unknown, what: string, max: number): unknown[] => {
  if (!Array.isArray(v)) throw new Bad(`${what} are missing`);
  if (v.length > max) throw new Bad(`A venue holds up to ${max} ${what}`);
  return v;
};
/** One line of plain text: no control characters, trimmed and cut to length. */
const line = (v: unknown, max: number): string =>
  typeof v === 'string'
    ? v
        // eslint-disable-next-line no-control-regex
        .replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2066-\u2069]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, max)
    : '';
const num = (v: unknown, lo: number, hi: number, step: number, what: string): number => {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new Bad(`${what} is not a number`);
  const n = Math.round(v / step) * step;
  if (n < lo || n > hi) throw new Bad(`${what} is outside the plot`);
  return n;
};
const oneOf = <T extends string>(v: unknown, all: readonly T[], what: string): T => {
  if (typeof v !== 'string' || !(all as readonly string[]).includes(v)) throw new Bad(`${what} is not one we know`);
  return v as T;
};
const rot = (v: unknown): 0 | 1 | 2 | 3 => (v === 1 || v === 2 || v === 3 ? v : 0);

/**
 * Check anything claiming to be a blueprint (a save, a share link, a draft in
 * this browser) and rebuild it field by field, so nothing unknown gets
 * through. Whatever this accepts, `compileBlueprint` can build.
 */
export function parseBlueprint(input: unknown): ParseResult {
  try {
    const b = obj(input, 'The venue');
    if (b.v !== BLUEPRINT_VERSION) throw new Bad('This venue was made with a newer version of Mingle');
    const brand = obj(b.brand ?? {}, 'The branding');

    const rooms: BpRoom[] = list(b.rooms, 'rooms', BLUEPRINT_LIMITS.rooms).map((raw) => {
      const r = obj(raw, 'A room');
      const kind = oneOf(r.kind, ROOM_KINDS, 'A room kind');
      const min = ROOM_MIN[kind];
      if (typeof r.id !== 'string' || !ROOM_ID.test(r.id)) throw new Bad('A room has a bad id');
      const label = line(r.label, BLUEPRINT_LIMITS.label) || 'Room';
      const w = num(r.w, min.w, ROOM_MAX, 1, `${label}: width`);
      const d = num(r.d, min.d, ROOM_MAX, 1, `${label}: depth`);
      const room: BpRoom = { id: r.id, kind, label, x: num(r.x, 0, PLOT - w, 1, label), z: num(r.z, 0, PLOT - d, 1, label), w, d };
      if (r.floor !== undefined) room.floor = oneOf(r.floor, FLOOR_IDS, 'A floor');
      if (r.wall !== undefined) room.wall = oneOf(r.wall, WALL_IDS, 'A wall');
      if (kind === 'hall') room.seating = r.seating === 'open' ? 'open' : 'rows';
      return room;
    });
    if (rooms.filter((r) => r.kind === 'hall').length !== 1) throw new Bad('A venue needs exactly one stage hall');
    if (new Set(rooms.map((r) => r.id)).size !== rooms.length) throw new Bad('Two rooms share an id');
    rooms.forEach((r, i) => {
      for (const o of rooms.slice(i + 1)) if (roomsOverlap(r, o)) throw new Bad(`${r.label} and ${o.label} overlap`);
    });

    const counts = new Map<string, number>();
    const items: BpItem[] = list(b.items, 'items', BLUEPRINT_LIMITS.items).map((raw) => {
      const i = obj(raw, 'An item');
      const type = oneOf(i.type, Object.keys(ITEMS) as ItemType[], 'An item');
      const spec = itemSpec(type);
      if (typeof i.id !== 'string' || !ITEM_ID.test(i.id)) throw new Bad('An item has a bad id');
      const n = (counts.get(type) ?? 0) + 1;
      counts.set(type, n);
      if (spec.max !== undefined && n > spec.max) throw new Bad(`A venue holds up to ${spec.max} of the same ${type}`);
      const item: BpItem = { id: i.id, type, x: num(i.x, 0, PLOT, 0.25, 'An item'), z: num(i.z, 0, PLOT, 0.25, 'An item'), rot: rot(i.rot) };
      if (typeof i.color === 'string' && HEX.test(i.color)) item.color = i.color.toLowerCase();
      if (spec.text) {
        const text = line(i.text, BLUEPRINT_LIMITS.text);
        if (text) item.text = text;
      }
      return item;
    });
    if (new Set(items.map((i) => i.id)).size !== items.length) throw new Bad('Two items share an id');

    const ids = new Set(rooms.map((r) => r.id));
    const links: Record<string, LinkMode> = {};
    for (const [key, mode] of Object.entries(obj(b.links ?? {}, 'Doorways')).slice(0, 200)) {
      const [p, q, more] = key.split('|');
      // Leftovers from deleted rooms are dropped rather than refused.
      if (!p || !q || more !== undefined || p === q || !ids.has(p) || !ids.has(q)) continue;
      links[linkKey(p, q)] = oneOf(mode, ['door', 'open', 'wall'] as const, 'A doorway');
    }

    const s = obj(b.spawn, 'The entrance');
    const blueprint: Blueprint = {
      v: 1,
      name: line(b.name, BLUEPRINT_LIMITS.name) || 'My venue',
      theme: oneOf(b.theme, THEME_IDS, 'The look'),
      brand: {
        name: line(brand.name, BLUEPRINT_LIMITS.brandName),
        line: line(brand.line, BLUEPRINT_LIMITS.brandLine),
        color: typeof brand.color === 'string' && HEX.test(brand.color) ? brand.color.toLowerCase() : '#d6006a',
      },
      rooms,
      items,
      links,
      spawn: { x: num(s.x, 0, PLOT, 0.25, 'The entrance'), z: num(s.z, 0, PLOT, 0.25, 'The entrance'), rot: rot(s.rot) },
    };
    if (brand.logo !== undefined && brand.logo !== null && brand.logo !== '') {
      if (typeof brand.logo !== 'string' || brand.logo.length > BLUEPRINT_LIMITS.logoChars) throw new Bad('That logo is too big');
      const m = LOGO.exec(brand.logo);
      if (!m || !MAGIC[m[1]!]!.test(m[2]!)) throw new Bad('The logo must be a PNG, JPEG or WebP picture');
      blueprint.brand.logo = brand.logo;
    }
    return { ok: true, blueprint };
  } catch (e) {
    if (e instanceof Bad) return { ok: false, error: e.message };
    throw e;
  }
}

/** The exhibitor booth slots a blueprint has, as the server's booth routes need them. */
export function blueprintBooths(b: Pick<Blueprint, 'items'>): Array<{ id: string; size: 'S' | 'M' | 'L' }> {
  return b.items.flatMap((i) => {
    const size = itemSpec(i.type).booth;
    return size ? [{ id: i.id, size }] : [];
  });
}
