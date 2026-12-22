import { type Blueprint, type BpItem, type BpRoom, type BpRoomKind, type ItemType, type LinkMode, linkKey, PLOT, type ThemeId } from '../../../../server/src/blueprint';
import { hallPlan, itemProblem, joinRooms, keepClear, settle } from './layout';

/** Ready-made layouts to start from, and furnished rooms to drop in. */

let seq = 0;
/** A short id no other room or item in the venue has. */
export function newId(prefix: 'r' | 'i', b: Pick<Blueprint, 'rooms' | 'items'> | null): string {
  const used = new Set([...(b?.rooms ?? []), ...(b?.items ?? [])].map((x) => x.id));
  for (;;) {
    const id = `${prefix}${(Date.now() % 46656).toString(36)}${(seq++ % 46656).toString(36)}`.slice(0, 9);
    if (!used.has(id)) return id;
  }
}

type Draft = [type: ItemType, x: number, z: number, rot?: BpItem['rot'], extra?: Pick<BpItem, 'text' | 'color'>];

/**
 * Sensible furniture for a room, as if somebody had already moved in.
 * Positions are within the room; a private room is drawn with its whiteboard
 * at the top, and turned to suit.
 */
function furniture({ w, d }: { w: number; d: number }, style: 'lounge' | 'meeting' | 'expo' | 'huddle' | 'none'): Draft[] {
  const out: Draft[] = [];
  if (style === 'lounge') {
    out.push(['plant', 1, 1], ['plant', w - 1, 1], ['couch', 2.5, d - 1.25, 2], ['coffeeTable', 2.5, d - 3], ['armchair', 5.25, d - 1.25, 2], ['lamp', 0.75, d - 3]);
    for (let x = 3; x <= w - 2.5; x += 3.5) for (let z = 3; z <= d - 5; z += 3.5) out.push(['highTable', x, z]);
  }
  if (style === 'meeting') {
    const long = w >= 11 || d >= 11;
    out.push([long ? 'boardTable' : 'meetingTable', w / 2, d / 2 + 0.25, w >= (long ? 9.5 : 5.5) ? 0 : 1], ['plant', 0.7, d - 0.7]);
  }
  if (style === 'huddle') out.push(['armchair', 0.75, 2, 1], ['armchair', w - 0.75, 2, 3], ['plant', 0.7, d - 0.7]);
  if (style === 'expo') {
    for (let x = 2; x + 1.5 < w; x += 3.5) {
      out.push(['boothS', x, 1.75, 0]);
      if (d >= 11) out.push(['boothS', x, d - 1.75, 2]);
    }
  }
  return out;
}

export interface RoomKit {
  id: string;
  name: string;
  blurb: string;
  kind: BpRoomKind;
  label: string;
  w: number;
  d: number;
  style: Parameters<typeof furniture>[1];
}

/** What "Add a room" offers. The hall isn't here: every venue has exactly one already. */
export const ROOM_KITS: RoomKit[] = [
  { id: 'lounge', name: 'Social lounge', blurb: 'High tables, sofas, confetti allowed', kind: 'social', label: 'Lounge', w: 12, d: 10, style: 'lounge' },
  { id: 'meeting', name: 'Meeting room', blurb: 'Soundproof, seats 8, whiteboard and screen', kind: 'private', label: 'Meeting room', w: 7, d: 6, style: 'meeting' },
  { id: 'board', name: 'Boardroom', blurb: 'Soundproof, one long table for 14', kind: 'private', label: 'Boardroom', w: 12, d: 7, style: 'meeting' },
  { id: 'pod', name: 'Quiet pod', blurb: 'Soundproof corner for a private chat', kind: 'private', label: 'Pod', w: 4, d: 4, style: 'huddle' },
  { id: 'expo', name: 'Expo floor', blurb: 'Booths exhibitors can dress themselves', kind: 'expo', label: 'Expo', w: 15, d: 12, style: 'expo' },
  { id: 'empty', name: 'Empty room', blurb: 'A blank floor to furnish yourself', kind: 'social', label: 'Room', w: 8, d: 8, style: 'none' },
];

/** The furniture a kit's room comes with, placed on the plot. Only what fits. */
export function furnish(b: Blueprint, room: BpRoom, style: RoomKit['style']): BpItem[] {
  const joins = joinRooms(b);
  const clear = keepClear(b, joins);
  const turn = room.kind === 'private' ? (['minZ', 'minX', 'maxZ', 'maxX'] as const).indexOf(joins.boards[room.id]!) : 0;
  const [w, d] = turn % 2 ? [room.d, room.w] : [room.w, room.d];
  const cos = [1, 0, -1, 0][turn]!;
  const sin = [0, 1, 0, -1][turn]!;
  const items = [...b.items];
  const added: BpItem[] = [];
  for (const [type, px, pz, rot = 0, extra] of furniture({ w, d }, style)) {
    const q = (n: number) => Math.round(n * 4) / 4;
    const [lx, lz] = [px - w / 2, pz - d / 2];
    const [x, z] = [room.w / 2 + lx * cos + lz * sin, room.d / 2 - lx * sin + lz * cos];
    const item: BpItem = { id: newId('i', { rooms: b.rooms, items }), type, x: q(room.x + x), z: q(room.z + z), rot: ((rot + turn) % 4) as BpItem['rot'], ...extra };
    if (itemProblem(b, item, clear, items)) continue;
    items.push(item);
    added.push(item);
  }
  return added;
}

interface Plan {
  name: string;
  theme: ThemeId;
  color: string;
  rooms: Array<Omit<BpRoom, 'id'> & { style?: RoomKit['style'] }>;
  items: Draft[];
  links?: Array<[number, number, LinkMode]>;
  spawn: { x: number; z: number; rot?: BpItem['rot'] };
}

function make(p: Plan): Blueprint {
  const rooms: BpRoom[] = p.rooms.map(({ style: _style, ...r }, i) => ({ ...r, id: `r${i + 1}`, ...(r.kind === 'hall' ? { seating: r.seating ?? 'rows' } : {}) }));
  let b: Blueprint = {
    v: 1,
    name: p.name,
    theme: p.theme,
    brand: { name: '', line: '', color: p.color },
    rooms,
    items: [],
    links: Object.fromEntries((p.links ?? []).map(([a, c, m]) => [linkKey(`r${a + 1}`, `r${c + 1}`), m])),
    spawn: { rot: 2, ...p.spawn },
  };
  b = { ...b, items: p.items.map(([type, x, z, rot = 0, extra], i) => ({ id: `i${i + 1}`, type, x, z, rot, ...extra })) };
  b = settle(b).blueprint;
  p.rooms.forEach((r, i) => {
    if (r.style) b = { ...b, items: [...b.items, ...furnish(b, rooms[i]!, r.style)] };
  });
  // Ids that don't depend on when the page loaded.
  return { ...b, items: b.items.map((x, i) => ({ ...x, id: `i${i + 1}` })) };
}

export interface Starter {
  id: string;
  name: string;
  blurb: string;
  build: () => Blueprint;
}

export const STARTERS: Starter[] = [
  {
    id: 'meetup',
    name: 'Meetup loft',
    blurb: 'A talk, a bar and two quiet pods',
    build: () =>
      make({
        name: 'Meetup loft',
        theme: 'daylight',
        color: '#d6006a',
        rooms: [
          { kind: 'hall', label: 'Main stage', x: 32, z: 22, w: 18, d: 18 },
          { kind: 'social', label: 'The bar', x: 28, z: 40, w: 26, d: 14, style: 'none' },
          { kind: 'private', label: 'Pod one', x: 54, z: 40, w: 5, d: 5, style: 'huddle' },
          { kind: 'private', label: 'Pod two', x: 54, z: 45, w: 5, d: 5, style: 'huddle' },
        ],
        items: [
          ['bar', 32, 42.25, 0, { text: 'THE BAR' }],
          ['highTable', 32, 47], ['highTable', 36, 49], ['highTable', 41, 47], ['highTable', 46, 49], ['highTable', 50, 46.5],
          ['couch', 30.25, 52.75, 2], ['coffeeTable', 30.25, 51], ['armchair', 33, 52.75, 2], ['couch', 51.5, 52.75, 2], ['coffeeTable', 51.5, 51],
          ['kiosk', 48.5, 42], ['plant', 29, 45], ['plant', 53, 41.5], ['neon', 46.5, 44.75, 0, { text: 'SAY HELLO' }],
          ['lamp', 28.75, 49.5], ['logo', 36.5, 44.75],
        ],
        spawn: { x: 41, z: 52 },
      }),
  },
  {
    id: 'expo',
    name: 'Expo day',
    blurb: 'Twelve booths round a keynote hall',
    build: () =>
      make({
        name: 'Expo day',
        theme: 'orbital',
        color: '#2f6fed',
        rooms: [
          { kind: 'hall', label: 'Keynote hall', x: 29, z: 12, w: 24, d: 24 },
          { kind: 'expo', label: 'Expo floor', x: 23, z: 36, w: 36, d: 20 },
          { kind: 'private', label: 'Deal room', x: 59, z: 38, w: 7, d: 7, style: 'meeting' },
          { kind: 'private', label: 'Press room', x: 59, z: 45, w: 7, d: 7, style: 'meeting' },
          { kind: 'social', label: 'Café', x: 13, z: 40, w: 10, d: 12, style: 'none' },
        ],
        items: [
          ...[25.5, 30, 34.5, 47.5, 52, 56.5].map((x): Draft => ['boothS', x, 53.75, 2]),
          ...[31, 35.5, 46.5, 51].map((x): Draft => ['boothS', x, 43.5, 0]),
          ['boothM', 26, 38.75], ['boothM', 55.5, 38.75],
          ['relay', 41, 46.5], ['logo', 41, 41.5],
          ['coffeeCart', 15.5, 41, 0], ['highTable', 16, 45], ['highTable', 20, 43], ['highTable', 16.5, 49], ['couch', 20.5, 50.75, 2], ['plant', 14, 51], ['kiosk', 24, 47, 1],
          ['plant', 24, 42], ['plant', 58, 54.75],
        ],
        spawn: { x: 41, z: 51 },
      }),
  },
  {
    id: 'offsite',
    name: 'Team away-day',
    blurb: 'Workshop tables and four breakout rooms',
    build: () =>
      make({
        name: 'Team away-day',
        theme: 'lodge',
        color: '#2f7d5b',
        rooms: [
          { kind: 'hall', label: 'Workshop', x: 30, z: 22, w: 20, d: 18, seating: 'open' },
          { kind: 'social', label: 'Fireside', x: 30, z: 40, w: 20, d: 12, style: 'none' },
          { kind: 'private', label: 'Oak', x: 23, z: 39, w: 7, d: 7, style: 'meeting' },
          { kind: 'private', label: 'Birch', x: 23, z: 46, w: 7, d: 7, style: 'meeting' },
          { kind: 'private', label: 'Cedar', x: 50, z: 39, w: 7, d: 7, style: 'meeting' },
          { kind: 'private', label: 'Willow', x: 50, z: 46, w: 7, d: 7, style: 'meeting' },
        ],
        items: [
          ...[33, 40, 47].map((x): Draft => ['roundTable', x, 31.75]),
          ['roundTable', 33, 36.5], ['roundTable', 47, 36.5],
          ['firePit', 40, 44.5], ['couch', 36.5, 44.5, 1], ['couch', 43.5, 44.5, 3], ['coffeeCart', 32.5, 40.75], ['tree', 48.5, 42.5], ['tree', 31.5, 50.5],
          ['highTable', 47, 50], ['highTable', 34.5, 50],
        ],
        spawn: { x: 40, z: 50 },
      }),
  },
  {
    id: 'rooftop',
    name: 'Summer party',
    blurb: 'Open air, festoon lights, fire pits',
    build: () =>
      make({
        name: 'Summer party',
        theme: 'sunset',
        color: '#f0633d',
        rooms: [
          { kind: 'hall', label: 'Bandstand', x: 32, z: 20, w: 16, d: 14, seating: 'open' },
          { kind: 'social', label: 'Terrace', x: 26, z: 34, w: 28, d: 18, style: 'none' },
          { kind: 'private', label: 'Cabana', x: 54, z: 36, w: 5, d: 6, style: 'huddle' },
        ],
        items: [
          ['bar', 30, 36.5, 0, { text: 'SUNDOWNERS' }], ['festoon', 40, 40], ['festoon', 33, 42.5], ['festoon', 47, 42.5],
          ['firePit', 33, 47.5], ['firePit', 47, 47.5], ['couch', 33, 50.5, 2], ['couch', 47, 50.5, 2], ['armchair', 30, 47.5, 1], ['armchair', 50, 47.5, 3],
          ['highTable', 37, 43.5], ['highTable', 43, 43.5], ['highTable', 40, 37.5], ['neon', 48.5, 36.5, 0, { text: 'GOLDEN HOUR' }],
          ['tree', 27.5, 40.5], ['tree', 52.5, 50.5], ['plant', 27, 51], ['arcade', 52.75, 44.5, 3],
        ],
        spawn: { x: 40, z: 49 },
      }),
  },
  {
    id: 'blank',
    name: 'Blank plot',
    blurb: 'One stage, one empty room, all yours',
    build: () =>
      make({
        name: 'My venue',
        theme: 'daylight',
        color: '#d6006a',
        rooms: [
          { kind: 'hall', label: 'Main stage', x: 32, z: 24, w: 16, d: 16 },
          { kind: 'social', label: 'Lobby', x: 32, z: 40, w: 16, d: 10 },
        ],
        items: [],
        spawn: { x: PLOT / 2, z: 47.5 },
      }),
  },
];

/** Biggest hall screen you get, for the room inspector ("Screen 13 m wide"). */
export const hallScreen = (r: BpRoom) => Math.round(hallPlan(r).screenWidth);
