import { type Blueprint, type BpItem, type BpRoom, type ItemType, itemSpec, linkKey, type LinkMode, PLOT } from '../../../../server/src/blueprint';
import type { Rect, Side } from './types';

/**
 * The thinking behind the venue builder: how touching rooms join up, where the
 * stage and its seats go, which spots furniture must keep clear of, and what
 * to do with things that no longer fit. Pure geometry on the plot (0 to 80
 * metres, z down the page), shared by the editor and `compileBlueprint`.
 */

export const WALL_T = 0.2;
/** Height of every room but the hall. */
export const ROOM_H = 3.4;
const EPS = 1e-6;

export const roomRect = (r: BpRoom): Rect => ({ minX: r.x, maxX: r.x + r.w, minZ: r.z, maxZ: r.z + r.d });
export const overlaps = (a: Rect, b: Rect) => a.minX < b.maxX - EPS && b.minX < a.maxX - EPS && a.minZ < b.maxZ - EPS && b.minZ < a.maxZ - EPS;
export const contains = (outer: Rect, inner: Rect) => inner.minX >= outer.minX - EPS && inner.maxX <= outer.maxX + EPS && inner.minZ >= outer.minZ - EPS && inner.maxZ <= outer.maxZ + EPS;
export const grow = (r: Rect, by: number): Rect => ({ minX: r.minX - by, maxX: r.maxX + by, minZ: r.minZ - by, maxZ: r.maxZ + by });

/** An item's footprint, turned the way it faces. */
export function itemRect(i: Pick<BpItem, 'type' | 'x' | 'z' | 'rot'>): Rect {
  const s = itemSpec(i.type);
  const [w, d] = i.rot % 2 ? [s.d, s.w] : [s.w, s.d];
  return { minX: i.x - w / 2, maxX: i.x + w / 2, minZ: i.z - d / 2, maxZ: i.z + d / 2 };
}

export function roomAt(b: Pick<Blueprint, 'rooms'>, x: number, z: number): BpRoom | undefined {
  return b.rooms.find((r) => x >= r.x && x <= r.x + r.w && z >= r.z && z <= r.z + r.d);
}

// ------------------------------------------------------------------ the hall

export interface HallPlan {
  stage: Rect;
  top: number;
  podium: Rect;
  steps: number[];
  apron: Rect;
  screenWidth: number;
  height: number;
  /** Rows of seats, or null for an open floor. */
  seats: { z0: number; rows: number; dz: number; blocks: Array<[number, number]> } | null;
  /** The part of the floor the rows take up. */
  seatArea: Rect | null;
}

/** The stage, screen and seating for a hall of this size. The stage is always at the top of the plan. */
export function hallPlan(r: BpRoom): HallPlan {
  const { minX, maxX, minZ, maxZ } = roomRect(r);
  const cx = (minX + maxX) / 2;
  const depth = Math.min(8, Math.max(4, Math.round(r.d * 0.26)));
  const half = Math.min(r.w - 2, 24) / 2;
  const stage = { minX: cx - half, maxX: cx + half, minZ, maxZ: minZ + depth };
  const px = cx + half * 0.55;
  const podium = { minX: px - 0.6, maxX: px + 0.6, minZ: stage.maxZ - 1.5, maxZ: stage.maxZ - 0.7 };
  const steps = half >= 8 ? [cx - half * 0.55, cx, cx + half * 0.55] : [cx - half * 0.45];
  const apron = { minX, maxX, minZ, maxZ: stage.maxZ + 2.4 };
  const screenWidth = Math.min(r.w - 2.4, 24);
  const height = Math.ceil((1.4 + screenWidth * (9 / 16) + screenWidth * 0.021 + 0.7) * 2) / 2;
  let seats: HallPlan['seats'] = null;
  let seatArea: Rect | null = null;
  if (r.seating !== 'open') {
    const z0 = apron.maxZ + 1.4;
    const dz = 2;
    const rows = Math.min(14, Math.floor((maxZ - 2 - 0.8 - z0) / dz) + 1);
    if (rows > 0) {
      seats = { z0, rows, dz, blocks: [[minX + 1.8, cx - 1], [cx + 1, maxX - 1.8]] };
      seatArea = { minX, maxX, minZ: apron.maxZ, maxZ: z0 + (rows - 1) * dz + 0.9 };
    }
  }
  return { stage, top: 1, podium, steps, apron, screenWidth, height, seats, seatArea };
}

// ------------------------------------------------------------------ doorways

/** Where two rooms touch. */
export interface Join {
  key: string;
  a: BpRoom;
  b: BpRoom;
  /** The side of `a` that `b` is on. */
  side: Side;
  /** The whole shared stretch of wall, along x or z. */
  span: [number, number];
  /** The wall line: x for minX/maxX sides, z for the others. */
  at: number;
  mode: LinkMode;
  /** What the organiser may switch between here. */
  choices: LinkMode[];
  /** The gap in the wall, unless it's a solid one. */
  gap: [number, number] | null;
}

const OPP: Record<Side, Side> = { minX: 'maxX', maxX: 'minX', minZ: 'maxZ', maxZ: 'minZ' };
export const alongX = (s: Side) => s === 'minZ' || s === 'maxZ';

function touching(a: BpRoom, b: BpRoom): Pick<Join, 'side' | 'span' | 'at'> | null {
  const A = roomRect(a);
  const B = roomRect(b);
  const zs: [number, number] = [Math.max(A.minZ, B.minZ), Math.min(A.maxZ, B.maxZ)];
  const xs: [number, number] = [Math.max(A.minX, B.minX), Math.min(A.maxX, B.maxX)];
  if (zs[1] > zs[0]) {
    if (A.maxX === B.minX) return { side: 'maxX', span: zs, at: A.maxX };
    if (A.minX === B.maxX) return { side: 'minX', span: zs, at: A.minX };
  }
  if (xs[1] > xs[0]) {
    if (A.maxZ === B.minZ) return { side: 'maxZ', span: xs, at: A.maxZ };
    if (A.minZ === B.maxZ) return { side: 'minZ', span: xs, at: A.minZ };
  }
  return null;
}

export interface Joins {
  joins: Join[];
  /** The wall each private room's whiteboard and screen hang on: always one without a doorway. */
  boards: Record<string, Side>;
}

const SIDES: Side[] = ['minZ', 'minX', 'maxX', 'maxZ'];

/**
 * Work out every doorway. Unless the organiser says otherwise: open rooms
 * flow into each other, the hall gets a wide doorway, and a private room gets
 * one door, onto the most open neighbour it has.
 */
export function joinRooms(b: Pick<Blueprint, 'rooms' | 'links'>): Joins {
  const joins: Join[] = [];
  b.rooms.forEach((p, i) => {
    for (const q of b.rooms.slice(i + 1)) {
      const t = touching(p, q);
      if (!t) continue;
      // The stretch a doorway could be in: clear of corners, the stage and the big screen.
      let [from, to] = [t.span[0] + 0.3, t.span[1] - 0.3];
      for (const [r, side] of [[p, t.side], [q, OPP[t.side]]] as const) {
        if (r.kind !== 'hall') continue;
        if (side === 'minZ') to = from;
        else if (!alongX(side)) from = Math.max(from, hallPlan(r).apron.maxZ + 0.2);
      }
      const isPrivate = p.kind === 'private' || q.kind === 'private';
      const isHall = p.kind === 'hall' || q.kind === 'hall';
      const width = Math.min(isPrivate ? 1.4 : isHall ? 3 : 2.4, to - from);
      const possible = to - from >= 1.2 - EPS;
      const choices: LinkMode[] = possible ? (isPrivate ? ['door', 'wall'] : ['door', 'open', 'wall']) : ['wall'];
      const wanted = b.links[linkKey(p.id, q.id)];
      const mode: LinkMode = !possible ? 'wall' : wanted === 'open' && isPrivate ? 'door' : (wanted ?? (isPrivate ? 'wall' : isHall ? 'door' : 'open'));
      const mid = (from + to) / 2;
      joins.push({ key: linkKey(p.id, q.id), a: p, b: q, ...t, mode, choices, gap: mode === 'wall' ? null : mode === 'open' ? [from, to] : [mid - width / 2, mid + width / 2] });
    }
  });

  // Private rooms: one door each, unless doors were chosen by hand.
  const openness = { social: 3, expo: 2, hall: 1, private: 0 } as const;
  const sideOf = (j: Join, r: BpRoom) => (j.a.id === r.id ? j.side : OPP[j.side]);
  const other = (j: Join, r: BpRoom) => (j.a.id === r.id ? j.b : j.a);
  const addDoor = (j: Join) => {
    let [from, to] = [j.span[0] + 0.3, j.span[1] - 0.3];
    for (const r of [j.a, j.b]) if (r.kind === 'hall' && !alongX(j.side)) from = Math.max(from, hallPlan(r).apron.maxZ + 0.2);
    const w = Math.min(1.4, to - from);
    j.mode = 'door';
    j.gap = [(from + to - w) / 2, (from + to + w) / 2];
  };
  const boards: Record<string, Side> = {};
  for (const r of b.rooms) {
    if (r.kind !== 'private') continue;
    const mine = joins.filter((j) => j.a.id === r.id || j.b.id === r.id);
    if (!mine.some((j) => j.gap)) {
      const best = mine
        .filter((j) => j.choices.length > 1 && b.links[j.key] !== 'wall')
        .sort((p, q) => openness[other(q, r).kind] - openness[other(p, r).kind] || q.span[1] - q.span[0] - (p.span[1] - p.span[0]))[0];
      if (best) addDoor(best);
    }
  }
  for (const r of b.rooms) {
    if (r.kind !== 'private') continue;
    const doors = joins.filter((j) => j.gap && (j.a.id === r.id || j.b.id === r.id));
    const used = new Set(doors.map((j) => sideOf(j, r)));
    const facing = doors[0] ? OPP[sideOf(doors[0], r)] : 'minZ';
    const free = [facing, ...SIDES].find((s) => !used.has(s));
    boards[r.id] = free ?? facing;
    if (free) continue;
    // Doors on all four sides: the board needs a wall, so that side loses its door.
    for (const j of doors) {
      if (sideOf(j, r) !== facing) continue;
      j.mode = 'wall';
      j.gap = null;
    }
  }
  return { joins, boards };
}

// ------------------------------------------------------------ what goes where

export interface Clear {
  rect: Rect;
  why: string;
}

/** Floor that furniture must leave alone: the stage and rows, doorways, the space in front of a whiteboard, and the way in. */
export function keepClear(b: Blueprint, j: Joins = joinRooms(b)): Clear[] {
  const out: Clear[] = [];
  for (const r of b.rooms) {
    if (r.kind === 'hall') {
      const h = hallPlan(r);
      out.push({ rect: h.apron, why: 'the stage' });
      if (h.seatArea) out.push({ rect: h.seatArea, why: 'the rows of seats' });
    } else if (r.kind === 'private') {
      const side = j.boards[r.id]!;
      const rect = roomRect(r);
      const D = 1.2;
      if (side === 'minZ') rect.maxZ = rect.minZ + D;
      if (side === 'maxZ') rect.minZ = rect.maxZ - D;
      if (side === 'minX') rect.maxX = rect.minX + D;
      if (side === 'maxX') rect.minX = rect.maxX - D;
      out.push({ rect, why: 'the whiteboard' });
    }
  }
  for (const x of j.joins) {
    if (!x.gap || x.mode !== 'door') continue;
    const [f, t] = x.gap;
    out.push({ rect: alongX(x.side) ? { minX: f, maxX: t, minZ: x.at - 1, maxZ: x.at + 1 } : { minX: x.at - 1, maxX: x.at + 1, minZ: f, maxZ: t }, why: 'a doorway' });
  }
  out.push({ rect: spawnRect(b.spawn), why: 'the entrance' });
  return out;
}

export const spawnRect = (s: { x: number; z: number }): Rect => ({ minX: s.x - 1, maxX: s.x + 1, minZ: s.z - 1, maxZ: s.z + 1 });

const INSET = WALL_T / 2 + 0.05;

/** Why an item can't stand there, or null if it can. */
export function itemProblem(b: Blueprint, item: Pick<BpItem, 'id' | 'type' | 'x' | 'z' | 'rot'>, clear: Clear[] = keepClear(b), items: BpItem[] = b.items): string | null {
  const rect = itemRect(item);
  const room = b.rooms.find((r) => contains(grow(roomRect(r), -INSET), rect));
  if (!room) return roomAt(b, item.x, item.z) ? 'That goes through a wall' : 'Put it inside a room';
  for (const c of clear) if (overlaps(c.rect, rect)) return `Keep ${c.why} clear`;
  for (const o of items) if (o.id !== item.id && overlaps(itemRect(o), rect)) return 'Something is already there';
  return null;
}

/** The nearest place an item fits, looking outwards from where it is. Tries the other way round too. */
export function nearestSpot(b: Blueprint, item: BpItem, reach: number, clear = keepClear(b), items = b.items, within?: BpRoom): BpItem | null {
  const step = 0.5;
  const n = Math.ceil(reach / step);
  const spots: Array<[number, number, number]> = [];
  for (let i = -n; i <= n; i++) for (let k = -n; k <= n; k++) if (i * i + k * k <= n * n) spots.push([i * i + k * k, i * step, k * step]);
  spots.sort((p, q) => p[0] - q[0]);
  for (const turn of [0, 1] as const) {
    for (const [, dx, dz] of spots) {
      const at = { ...item, x: item.x + dx, z: item.z + dz, rot: ((item.rot + turn) % 4) as BpItem['rot'] };
      if (within && roomAt({ rooms: [within] }, at.x, at.z) === undefined) continue;
      if (!itemProblem(b, at, clear, items)) return at;
    }
  }
  return null;
}

/** Whether people can arrive here: inside an open room, clear of its walls, stage and seats. */
export function spawnOk(b: Blueprint, s: { x: number; z: number }): boolean {
  const rect = spawnRect(s);
  const room = b.rooms.find((r) => contains(grow(roomRect(r), -0.4), rect));
  if (!room || room.kind === 'private') return false;
  if (room.kind === 'hall') {
    const h = hallPlan(room);
    if (overlaps(h.apron, rect) || (h.seatArea && overlaps(h.seatArea, rect))) return false;
  }
  return true;
}

export interface Settled {
  blueprint: Blueprint;
  moved: number;
  removed: BpItem[];
}

/**
 * Make a blueprint tidy after a change: the entrance is somewhere people can
 * stand, and every item has its own clear spot. Things in the way shuffle to
 * the nearest free place in the same room; what can't fit is taken out, and
 * reported so the editor can say so (and undo it).
 */
export function settle(b: Blueprint): Settled {
  let next: Blueprint = b;
  if (!spawnOk(b, b.spawn)) {
    // Prefer the bottom of a social space, looking up towards the stage.
    const rank = { social: 0, expo: 1, hall: 2, private: 3 } as const;
    outer: for (const r of [...b.rooms].sort((p, q) => rank[p.kind] - rank[q.kind])) {
      for (let z = r.z + r.d - 1.5; z >= r.z + 1.5; z -= 0.5) {
        for (let k = 0; k <= r.w / 2; k += 0.5) {
          for (const x of [r.x + r.w / 2 + k, r.x + r.w / 2 - k]) {
            if (!spawnOk(b, { x, z })) continue;
            next = { ...b, spawn: { x, z, rot: 2 } };
            break outer;
          }
        }
      }
    }
  }
  const clear = keepClear(next);
  const kept: BpItem[] = [];
  const homeless: BpItem[] = [];
  for (const i of next.items) (itemProblem(next, i, clear, kept) ? homeless : kept).push(i);
  if (!homeless.length) return { blueprint: next, moved: 0, removed: [] };
  const removed: BpItem[] = [];
  let moved = 0;
  for (const i of homeless) {
    const home = roomAt(next, i.x, i.z);
    const spot = home ? nearestSpot(next, i, 5, clear, kept, home) : null;
    if (spot) {
      kept.push(spot);
      moved++;
    } else removed.push(i);
  }
  return { blueprint: { ...next, items: kept }, moved, removed };
}

/** Rooms nobody can walk to from the entrance, going by the doorways. */
export function cutOff(b: Blueprint, j: Joins = joinRooms(b)): BpRoom[] {
  const start = roomAt(b, b.spawn.x, b.spawn.z);
  const seen = new Set<string>(start ? [start.id] : []);
  const todo = [...seen];
  while (todo.length) {
    const id = todo.pop()!;
    for (const x of j.joins) {
      if (!x.gap || (x.a.id !== id && x.b.id !== id)) continue;
      const next = x.a.id === id ? x.b.id : x.a.id;
      if (!seen.has(next)) {
        seen.add(next);
        todo.push(next);
      }
    }
  }
  return b.rooms.filter((r) => !seen.has(r.id));
}

/** Where a room of this size could go: against an existing one, nearest to a point. */
export function placeRoom(b: Blueprint, w: number, d: number, near: { x: number; z: number }): { x: number; z: number } | null {
  let best: { x: number; z: number } | null = null;
  let bestScore = Infinity;
  const fits = (x: number, z: number) => x >= 0 && z >= 0 && x + w <= PLOT && z + d <= PLOT && !b.rooms.some((r) => overlaps(roomRect(r), { minX: x, maxX: x + w, minZ: z, maxZ: z + d }));
  for (const r of b.rooms) {
    const tries: Array<[number, number, number]> = [];
    const hall = r.kind === 'hall' ? hallPlan(r) : null;
    // Beside it (below the stage for a hall), or below it. Above only for rooms without a stage.
    const zFrom = hall ? Math.ceil(hall.apron.maxZ) - Math.max(0, d - 3) : r.z - d + 2;
    for (let z = zFrom; z <= r.z + r.d - 2; z++) tries.push([r.x + r.w, z, 0], [r.x - w, z, 0]);
    for (let x = r.x - w + 2; x <= r.x + r.w - 2; x++) {
      tries.push([x, r.z + r.d, 0]);
      if (!hall) tries.push([x, r.z - d, 0]);
    }
    for (const [x, z] of tries) {
      if (!fits(x, z)) continue;
      // Near where they're looking, lined up with a neighbour's edge if there's a choice.
      const lined = x === r.x || z === r.z || x + w === r.x + r.w || z + d === r.z + r.d ? 0 : 2;
      const score = Math.hypot(x + w / 2 - near.x, z + d / 2 - near.z) + lined + (hall ? 1.5 : 0);
      if (score < bestScore) {
        bestScore = score;
        best = { x, z };
      }
    }
  }
  return best;
}

export function countOf(b: Pick<Blueprint, 'items'>, type: ItemType): number {
  return b.items.reduce((n, i) => n + (i.type === type ? 1 : 0), 0);
}
