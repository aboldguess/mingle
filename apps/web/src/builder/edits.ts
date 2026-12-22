import { type Blueprint, BLUEPRINT_LIMITS, type BpItem, type BpRoom, countOf, type ItemType, itemSpec, linkKey, type LinkMode, PLOT, ROOM_MAX, ROOM_MIN } from './parts';
import { itemProblem, itemRect, joinRooms, keepClear, nearestSpot, overlaps, placeRoom, roomAt, roomRect, settle, type Settled, spawnOk } from '../world/venues/layout';
import { furnish, newId, type RoomKit } from '../world/venues/starters';

/**
 * Every change the builder can make, as plain functions from one blueprint to
 * the next. Each returns either the new blueprint (tidied, with a note of what
 * had to move) or the reason it can't be done.
 */

export type Sel = { kind: 'room' | 'item'; id: string } | { kind: 'spawn' } | null;
export type Edit = ({ ok: true; select?: Sel } & Settled) | { ok: false; why: string };

const no = (why: string): Edit => ({ ok: false, why });
const done = (b: Blueprint, select?: Sel): Edit => ({ ok: true, select, ...settle(b) });
const quarter = (n: number) => Math.round(n * 4) / 4;

export const roomOf = (b: Blueprint, id: string) => b.rooms.find((r) => r.id === id);
export const itemOf = (b: Blueprint, id: string) => b.items.find((i) => i.id === id);
export const itemsIn = (b: Blueprint, r: BpRoom) => b.items.filter((i) => roomAt({ rooms: [r] }, i.x, i.z));

/** "Meeting room", then "Meeting room 2". */
function freshLabel(b: Blueprint, label: string): string {
  const base = label.replace(/ \d+$/, '');
  const used = new Set(b.rooms.map((r) => r.label.toLowerCase()));
  if (!used.has(base.toLowerCase())) return base;
  for (let n = 2; ; n++) if (!used.has(`${base} ${n}`.toLowerCase())) return `${base} ${n}`.slice(0, BLUEPRINT_LIMITS.label);
}

export function addRoom(b: Blueprint, kit: RoomKit, near: { x: number; z: number }): Edit {
  if (b.rooms.length >= BLUEPRINT_LIMITS.rooms) return no(`A venue holds up to ${BLUEPRINT_LIMITS.rooms} rooms.`);
  const at = placeRoom(b, kit.w, kit.d, near) ?? placeRoom(b, kit.d, kit.w, near);
  if (!at) return no('There’s no space on the plot for that. Move or shrink a room first.');
  const turned = !placeRoom(b, kit.w, kit.d, near);
  const room: BpRoom = { id: newId('r', b), kind: kit.kind, label: freshLabel(b, kit.label), ...at, w: turned ? kit.d : kit.w, d: turned ? kit.w : kit.d };
  const next = { ...b, rooms: [...b.rooms, room] };
  const items = furnish(next, room, kit.style).slice(0, BLUEPRINT_LIMITS.items - b.items.length);
  return done({ ...next, items: [...next.items, ...items] }, { kind: 'room', id: room.id });
}

/** Whether a room could sit here: on the plot and not on top of another. */
export function roomFits(b: Blueprint, id: string, r: { x: number; z: number; w: number; d: number }): boolean {
  if (r.x < 0 || r.z < 0 || r.x + r.w > PLOT || r.z + r.d > PLOT) return false;
  const rect = { minX: r.x, maxX: r.x + r.w, minZ: r.z, maxZ: r.z + r.d };
  return !b.rooms.some((o) => o.id !== id && overlaps(roomRect(o), rect));
}

const SNAP: Array<[number, number]> = [];
for (let x = -4; x <= 4; x++) for (let z = -4; z <= 4; z++) SNAP.push([x, z]);

/**
 * Where a dragged room lands: the nearest whole-metre spot that doesn't
 * overlap anything, leaning towards spots where it touches a neighbour, so
 * rooms click together instead of leaving slivers.
 */
export function dragRoom(b: Blueprint, r: BpRoom, x: number, z: number): { x: number; z: number } | null {
  let best: { x: number; z: number } | null = null;
  let score = Infinity;
  for (const [dx, dz] of SNAP) {
    const at = { x: Math.round(x) + dx, z: Math.round(z) + dz, w: r.w, d: r.d };
    if (!roomFits(b, r.id, at)) continue;
    let touch = 0;
    for (const o of b.rooms) {
      if (o.id === r.id) continue;
      const side = at.x + at.w === o.x || o.x + o.w === at.x ? Math.min(at.z + at.d, o.z + o.d) - Math.max(at.z, o.z) : 0;
      const end = at.z + at.d === o.z || o.z + o.d === at.z ? Math.min(at.x + at.w, o.x + o.w) - Math.max(at.x, o.x) : 0;
      touch = Math.max(touch, side, end);
    }
    const s = Math.hypot(at.x - x, at.z - z) - (touch >= 2 ? 1.7 : 0);
    if (s < score) {
      score = s;
      best = { x: at.x, z: at.z };
    }
  }
  return best;
}

/** Furniture and the entrance travel with their room. */
export function moveRoom(b: Blueprint, id: string, x: number, z: number): Edit {
  const r = roomOf(b, id);
  if (!r) return no('That room is gone.');
  if (!roomFits(b, id, { ...r, x, z })) return no('Rooms can’t overlap.');
  const [dx, dz] = [x - r.x, z - r.z];
  const mine = new Set(itemsIn(b, r).map((i) => i.id));
  const spawnHere = Boolean(roomAt({ rooms: [r] }, b.spawn.x, b.spawn.z));
  return done({
    ...b,
    rooms: b.rooms.map((o) => (o.id === id ? { ...o, x, z } : o)),
    items: b.items.map((i) => (mine.has(i.id) ? { ...i, x: i.x + dx, z: i.z + dz } : i)),
    spawn: spawnHere ? { ...b.spawn, x: b.spawn.x + dx, z: b.spawn.z + dz } : b.spawn,
  });
}

export type Edge = 'minX' | 'maxX' | 'minZ' | 'maxZ';

/** Pull one wall in or out, stopping at the smallest and biggest size, the plot's edge and other rooms. */
export function pullWall(b: Blueprint, r: BpRoom, edge: Edge, to: number): { x: number; z: number; w: number; d: number } {
  const min = ROOM_MIN[r.kind];
  const size = (at: number) => {
    if (edge === 'minX') return { x: at, z: r.z, w: r.x + r.w - at, d: r.d };
    if (edge === 'maxX') return { x: r.x, z: r.z, w: at - r.x, d: r.d };
    if (edge === 'minZ') return { x: r.x, z: at, w: r.w, d: r.z + r.d - at };
    return { x: r.x, z: r.z, w: r.w, d: at - r.z };
  };
  const now = { minX: r.x, maxX: r.x + r.w, minZ: r.z, maxZ: r.z + r.d }[edge];
  const goal = Math.round(to);
  const step = Math.sign(goal - now);
  let best = size(now);
  for (let at = now; step !== 0 && at !== goal + step; at += step) {
    const s = size(at);
    if (s.w < min.w || s.d < min.d || s.w > ROOM_MAX || s.d > ROOM_MAX || !roomFits(b, r.id, s)) break;
    best = s;
  }
  return best;
}

export function resizeRoom(b: Blueprint, id: string, to: { x: number; z: number; w: number; d: number }): Edit {
  const r = roomOf(b, id);
  if (!r) return no('That room is gone.');
  const min = ROOM_MIN[r.kind];
  if (to.w < min.w || to.d < min.d) return no(`${r.kind === 'hall' ? 'The stage hall' : 'This room'} needs at least ${min.w} by ${min.d} metres.`);
  if (to.w > ROOM_MAX || to.d > ROOM_MAX) return no(`Rooms go up to ${ROOM_MAX} metres a side.`);
  if (!roomFits(b, id, to)) return no('Another room, or the edge of the plot, is in the way.');
  // Keep furniture that was in this room out of the neighbours: settle() looks for a home in the room it stands in.
  const mine = new Set(itemsIn(b, r).map((i) => i.id));
  const clamp = (v: number, lo: number, hi: number) => quarter(Math.min(Math.max(v, lo), hi));
  return done({
    ...b,
    rooms: b.rooms.map((o) => (o.id === id ? { ...o, ...to } : o)),
    items: b.items.map((i) => (mine.has(i.id) ? { ...i, x: clamp(i.x, to.x + 0.5, to.x + to.w - 0.5), z: clamp(i.z, to.z + 0.5, to.z + to.d - 0.5) } : i)),
  });
}

/** Bigger or smaller by a metre from the inspector: try growing one way, then the other. */
export function stepRoom(b: Blueprint, id: string, dw: number, dd: number): Edit {
  const r = roomOf(b, id);
  if (!r) return no('That room is gone.');
  const first = resizeRoom(b, id, { x: r.x, z: r.z, w: r.w + dw, d: r.d + dd });
  return first.ok ? first : ((other) => (other.ok ? other : first))(resizeRoom(b, id, { x: r.x - dw, z: r.z - dd, w: r.w + dw, d: r.d + dd }));
}

export function changeRoom(b: Blueprint, id: string, patch: Partial<Pick<BpRoom, 'label' | 'floor' | 'wall' | 'seating'>>): Edit {
  const next = { ...b, rooms: b.rooms.map((r) => (r.id === id ? { ...r, ...patch } : r)) };
  return patch.seating ? done(next) : { ok: true, blueprint: next, moved: 0, removed: [] };
}

export function setLink(b: Blueprint, p: string, q: string, mode: LinkMode): Edit {
  return done({ ...b, links: { ...b.links, [linkKey(p, q)]: mode } });
}

export function copyRoom(b: Blueprint, id: string): Edit {
  const r = roomOf(b, id);
  if (!r) return no('That room is gone.');
  if (r.kind === 'hall') return no('A venue has one stage hall.');
  if (b.rooms.length >= BLUEPRINT_LIMITS.rooms) return no(`A venue holds up to ${BLUEPRINT_LIMITS.rooms} rooms.`);
  const at = placeRoom(b, r.w, r.d, { x: r.x + r.w, z: r.z + r.d / 2 });
  if (!at) return no('There’s no space on the plot for another one that size.');
  const room = { ...r, id: newId('r', b), label: freshLabel(b, r.label), ...at };
  const items = [...b.items];
  for (const i of itemsIn(b, r)) {
    const max = itemSpec(i.type).max;
    if (items.length >= BLUEPRINT_LIMITS.items || (max !== undefined && countOf({ items }, i.type) >= max)) continue;
    items.push({ ...i, id: newId('i', { rooms: b.rooms, items }), x: i.x + at.x - r.x, z: i.z + at.z - r.z });
  }
  return done({ ...b, rooms: [...b.rooms, room], items }, { kind: 'room', id: room.id });
}

export function removeRoom(b: Blueprint, id: string): Edit {
  const r = roomOf(b, id);
  if (!r) return no('That room is gone.');
  if (r.kind === 'hall') return no('Every venue needs its stage hall. You can shrink it or move it.');
  const mine = new Set(itemsIn(b, r).map((i) => i.id));
  return done({ ...b, rooms: b.rooms.filter((o) => o.id !== id), links: Object.fromEntries(Object.entries(b.links).filter(([k]) => !k.split('|').includes(id))), items: b.items.filter((i) => !mine.has(i.id)) }, null);
}

/** Why another of these can't be added, or null. */
export function itemLimit(b: Blueprint, type: ItemType): string | null {
  if (b.items.length >= BLUEPRINT_LIMITS.items) return `A venue holds up to ${BLUEPRINT_LIMITS.items} pieces of furniture.`;
  const max = itemSpec(type).max;
  return max !== undefined && countOf(b, type) >= max ? (max === 1 ? 'There’s only one of those per venue.' : `A venue holds up to ${max} of those.`) : null;
}

/** Put a new item as close as possible to a point: `reach` metres is as far as it will wander. */
export function addItem(b: Blueprint, type: ItemType, at: { x: number; z: number }, reach = 45): Edit {
  const limit = itemLimit(b, type);
  if (limit) return no(limit);
  const item: BpItem = { id: newId('i', b), type, x: quarter(at.x), z: quarter(at.z), rot: 0 };
  const spot = nearestSpot(b, item, Math.min(reach, 8)) ?? (reach > 8 ? nearestSpot(b, item, reach) : null);
  if (!spot) return no(reach > 8 ? 'There’s no clear floor big enough for that. Make a room bigger, or move something.' : (itemProblem(b, item) ?? 'It doesn’t fit there.'));
  return done({ ...b, items: [...b.items, spot] }, { kind: 'item', id: spot.id });
}

export function moveItem(b: Blueprint, id: string, x: number, z: number, reach = 1.5): Edit {
  const i = itemOf(b, id);
  if (!i) return no('That’s gone.');
  const want = { ...i, x: quarter(x), z: quarter(z) };
  const why = itemProblem(b, want);
  if (!why) return done({ ...b, items: b.items.map((o) => (o.id === id ? want : o)) });
  const near = reach > 0 ? nearestSpot(b, want, reach) : null;
  // Only nudged aside, never turned, when it's being dragged.
  if (!near || near.rot !== i.rot) return no(`${why}.`);
  return done({ ...b, items: b.items.map((o) => (o.id === id ? near : o)) });
}

export function turnItem(b: Blueprint, id: string): Edit {
  const i = itemOf(b, id);
  if (!i) return no('That’s gone.');
  const turned = { ...i, rot: ((i.rot + 1) % 4) as BpItem['rot'] };
  const spot = itemProblem(b, turned) ? nearestSpot(b, turned, 2.5) : turned;
  if (!spot || spot.rot !== turned.rot) return no('There isn’t room to turn it here.');
  return done({ ...b, items: b.items.map((o) => (o.id === id ? spot : o)) });
}

export function changeItem(b: Blueprint, id: string, patch: Partial<Pick<BpItem, 'text' | 'color'>>): Edit {
  return { ok: true, blueprint: { ...b, items: b.items.map((i) => (i.id === id ? { ...i, ...patch } : i)) }, moved: 0, removed: [] };
}

export function copyItem(b: Blueprint, id: string): Edit {
  const i = itemOf(b, id);
  if (!i) return no('That’s gone.');
  const limit = itemLimit(b, i.type);
  if (limit) return no(limit);
  const r = itemRect(i);
  const copy = { ...i, id: newId('i', b) };
  const spot = nearestSpot(b, { ...copy, x: quarter(i.x + (r.maxX - r.minX) + 0.25) }, 1) ?? nearestSpot(b, copy, 12);
  if (!spot) return no('There’s no clear floor nearby for another one.');
  return done({ ...b, items: [...b.items, spot] }, { kind: 'item', id: spot.id });
}

export function removeItem(b: Blueprint, id: string): Edit {
  return done({ ...b, items: b.items.filter((i) => i.id !== id) }, null);
}

export function moveSpawn(b: Blueprint, x: number, z: number): Edit {
  const s = { ...b.spawn, x: quarter(x), z: quarter(z) };
  if (!spawnOk(b, s)) return no('People need to arrive in an open room, clear of the walls, the stage and the seats.');
  return done({ ...b, spawn: s });
}
export function turnSpawn(b: Blueprint): Edit {
  return done({ ...b, spawn: { ...b.spawn, rot: ((b.spawn.rot + 1) % 4) as BpItem['rot'] } });
}

/** The doorways of one room, for its panel. */
export function doorsOf(b: Blueprint, id: string) {
  return joinRooms(b)
    .joins.filter((j) => j.a.id === id || j.b.id === id)
    .map((j) => ({ other: j.a.id === id ? j.b : j.a, mode: j.mode, choices: j.choices }));
}

export { keepClear };
