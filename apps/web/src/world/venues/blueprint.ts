import { type Blueprint, type BpItem, type BpRoom, type FloorId, itemSpec, PLOT, type ThemeId, type WallId } from '../../../../server/src/blueprint';
import { shade } from '../textures';
import { alongX, grow, hallPlan, itemProblem, itemRect, joinRooms, keepClear, overlaps, ROOM_H, roomRect, WALL_T } from './layout';
import type { BoothSlot, FloorStyle, PropDef, Rect, RoomDef, Side, VenueDef, WallRun, WallStyle } from './types';

export * from '../../../../server/src/blueprint';

/**
 * Turns a blueprint from the venue builder into a VenueDef the engine can
 * build: walls with doorways where rooms touch, a stage and seats sized to the
 * hall, ceilings, signs over doors, and the look's sky and scenery.
 */

interface Theme {
  name: string;
  blurb: string;
  /** Swatches for the picker: sky, wall, floor. */
  swatch: [string, string, string];
  sky: VenueDef['sky'];
  light: VenueDef['light'];
  floors: { social: FloorId; hall: FloorId; expo: FloorId; private: FloorId };
  floor: Record<Exclude<FloorId, 'brand'>, FloorStyle>;
  /** Outside walls. */
  outside: WallId;
  wall: WallStyle;
  hallWall: WallStyle;
  frame: string;
  rail: string;
  /** null = open to the sky. */
  ceiling: { color: string; panel: string } | null;
  scenery: 'park' | 'city' | 'stars';
  ink: string;
  seat: string;
  wood: string;
  chair: string;
}

const FLOORS: Theme['floor'] = {
  tiles: { type: 'checker', a: '#e4dccd', b: '#ebe5d9' },
  carpet: { type: 'carpet', a: '#4b5563', b: '#59626f', tile: 3 },
  boards: { type: 'boards', a: '#c9a87c', b: '#bf9d70', tile: 3 },
  concrete: { type: 'checker', a: '#b9b8b2', b: '#c1c0ba', tile: 8 },
  lawn: { type: 'boards', a: '#7fb069', b: '#78a862', tile: 6 },
};

export const THEMES: Record<ThemeId, Theme> = {
  daylight: {
    name: 'Daylight',
    blurb: 'Bright rooms, big windows, parkland outside',
    swatch: ['#a6c9e6', '#f0ece4', '#c9a87c'],
    sky: { top: '#5f9fd6', mid: '#a6c9e6', bottom: '#e8eff2', fog: '#d3e3ec', fogNear: 80, fogFar: 200 },
    light: { sky: '#ffffff', ground: '#b4ab9c', intensity: 1.9, sun: '#fff4dc', sunIntensity: 1.2 },
    floors: { social: 'boards', hall: 'carpet', expo: 'concrete', private: 'carpet' },
    floor: FLOORS,
    outside: 'window',
    wall: { type: 'plain', color: '#efeae1' },
    hallWall: { type: 'panel', base: '#e4ded3', stripe: '#c4ae8c' },
    frame: '#5b6470',
    rail: '#5b6470',
    ceiling: { color: '#eceae4', panel: '#ffffff' },
    scenery: 'park',
    ink: '#3f4a5a',
    seat: '#5d6f86',
    wood: '#cdbfa6',
    chair: '#34495e',
  },
  midnight: {
    name: 'Midnight neon',
    blurb: 'Dark walls, glowing trim, city lights',
    swatch: ['#0d0b1c', '#2a2541', '#352b57'],
    sky: { top: '#07060f', mid: '#14112a', bottom: '#2a2450', fog: '#14112a', fogNear: 60, fogFar: 170 },
    light: { sky: '#e9e4ff', ground: '#3b3350', intensity: 2.1, sun: '#f3eaff', sunIntensity: 1 },
    floors: { social: 'carpet', hall: 'carpet', expo: 'tiles', private: 'carpet' },
    floor: {
      tiles: { type: 'checker', a: '#1f1c33', b: '#2a2644', tile: 3 },
      carpet: { type: 'carpet', a: '#2b2347', b: '#352b57', tile: 3 },
      boards: { type: 'boards', a: '#3a2f45', b: '#332a3d', tile: 3 },
      concrete: { type: 'checker', a: '#34323f', b: '#393744', tile: 8 },
      lawn: { type: 'boards', a: '#2f5a45', b: '#2a5240', tile: 6 },
    },
    outside: 'solid',
    wall: { type: 'panel', base: '#3a3360', stripe: '#7cf3ff' },
    hallWall: { type: 'panel', base: '#322b54', stripe: '#7cf3ff' },
    frame: '#6d62a8',
    rail: '#6d62a8',
    ceiling: { color: '#1b1730', panel: '#4a3f7d' },
    scenery: 'city',
    ink: '#e9e4ff',
    seat: '#5a3f8c',
    wood: '#4a3d63',
    chair: '#4f438a',
  },
  sunset: {
    name: 'Sunset terrace',
    blurb: 'Open-air decking above the city at golden hour',
    swatch: ['#f08a5d', '#efe1c4', '#a7835f'],
    sky: { top: '#36457a', mid: '#f08a5d', bottom: '#ffd29a', fog: '#e9906a', fogNear: 70, fogFar: 230 },
    light: { sky: '#ffe9d0', ground: '#6a5a50', intensity: 1.6, sun: '#ffd3a0', sunIntensity: 1.6 },
    floors: { social: 'boards', hall: 'boards', expo: 'boards', private: 'tiles' },
    floor: { ...FLOORS, boards: { type: 'boards', a: '#a7835f', b: '#94724f', tile: 3 }, tiles: { type: 'checker', a: '#d9c3a0', b: '#e2cfb0', tile: 3 } },
    outside: 'rail',
    wall: { type: 'plain', color: '#efe1c4' },
    hallWall: { type: 'plain', color: '#e3cfa9' },
    frame: '#2f2a26',
    rail: '#2f2a26',
    ceiling: null,
    scenery: 'city',
    ink: '#3b3330',
    seat: '#b0603f',
    wood: '#8a6a4c',
    chair: '#7a4a38',
  },
  lodge: {
    name: 'Timber lodge',
    blurb: 'Warm wood, deep greens and trees outside',
    swatch: ['#cfd8c0', '#a9825a', '#8a5f3c'],
    sky: { top: '#7fa3b8', mid: '#c4d2cf', bottom: '#efe6d0', fog: '#d5dccf', fogNear: 60, fogFar: 180 },
    light: { sky: '#fff3df', ground: '#8a7358', intensity: 1.75, sun: '#ffe2b0', sunIntensity: 1.4 },
    floors: { social: 'boards', hall: 'carpet', expo: 'boards', private: 'carpet' },
    floor: { ...FLOORS, boards: { type: 'boards', a: '#9b6d45', b: '#8f633d', tile: 3 }, carpet: { type: 'carpet', a: '#3f5a48', b: '#4a6854', tile: 3 }, tiles: { type: 'checker', a: '#cdbb9e', b: '#d6c6ab' } },
    outside: 'window',
    wall: { type: 'plain', color: '#c79d6f' },
    hallWall: { type: 'panel', base: '#b98d5f', stripe: '#6e4a2e' },
    frame: '#5b3d26',
    rail: '#5b3d26',
    ceiling: { color: '#a77d53', panel: '#ffeccb' },
    scenery: 'park',
    ink: '#4a2f1c',
    seat: '#7c3f34',
    wood: '#7a5233',
    chair: '#3f5a48',
  },
  orbital: {
    name: 'Space station',
    blurb: 'White panels, a planet turning below the windows',
    swatch: ['#05060d', '#dfe4ec', '#8f9bb0'],
    sky: { top: '#020308', mid: '#05070f', bottom: '#0a0f1f', fog: '#0a0f1f', fogNear: 90, fogFar: 260 },
    light: { sky: '#f2f6ff', ground: '#77809a', intensity: 1.75, sun: '#ffffff', sunIntensity: 1.2 },
    floors: { social: 'tiles', hall: 'carpet', expo: 'concrete', private: 'carpet' },
    floor: {
      tiles: { type: 'checker', a: '#aab4c6', b: '#b6c0d1', tile: 8 },
      carpet: { type: 'carpet', a: '#34405c', b: '#3e4c6b', tile: 3 },
      boards: { type: 'boards', a: '#8b93a3', b: '#828a9a', tile: 3 },
      concrete: { type: 'checker', a: '#8f98aa', b: '#99a2b4', tile: 8 },
      lawn: { type: 'boards', a: '#6fa886', b: '#68a07f', tile: 6 },
    },
    outside: 'window',
    wall: { type: 'panel', base: '#dfe4ec', stripe: '#5aa7ff' },
    hallWall: { type: 'panel', base: '#c9d1de', stripe: '#5aa7ff' },
    frame: '#9aa6bb',
    rail: '#9aa6bb',
    ceiling: { color: '#cfd6e2', panel: '#ffffff' },
    scenery: 'stars',
    ink: '#24304a',
    seat: '#3f6fb0',
    wood: '#c3ccda',
    chair: '#3c4a68',
  },
  garden: {
    name: 'Garden party',
    blurb: 'Lawns, low hedges and a summer sky',
    swatch: ['#8cc4ea', '#5f8f57', '#7fb069'],
    sky: { top: '#4f9ade', mid: '#9ccdf0', bottom: '#eef6ee', fog: '#d9ebee', fogNear: 80, fogFar: 210 },
    light: { sky: '#ffffff', ground: '#8aa77a', intensity: 1.85, sun: '#fff2cf', sunIntensity: 1.6 },
    floors: { social: 'lawn', hall: 'lawn', expo: 'boards', private: 'boards' },
    floor: FLOORS,
    outside: 'rail',
    wall: { type: 'plain', color: '#f3efe2' },
    hallWall: { type: 'plain', color: '#e6e8d6' },
    frame: '#ffffff',
    rail: '#4f7d4a',
    ceiling: null,
    scenery: 'park',
    ink: '#33523a',
    seat: '#f3efe2',
    wood: '#b98f62',
    chair: '#f3efe2',
  },
};

export const WALL_NAMES: Record<WallId, string> = { solid: 'Solid', window: 'Windows', glass: 'Glass', rail: 'Low rail' };
export const FLOOR_NAMES: Record<FloorId, string> = { tiles: 'Tiles', carpet: 'Carpet', boards: 'Boards', concrete: 'Concrete', lawn: 'Lawn', brand: 'Your colour' };

/** Plot coordinates to world: the middle of the plot is the origin, so nothing jumps when a room moves. */
const O = PLOT / 2;
export const toWorld = (v: number) => v - O;
export const toPlot = (v: number) => v + O;
const shift = (r: Rect): Rect => ({ minX: r.minX - O, maxX: r.maxX - O, minZ: r.minZ - O, maxZ: r.maxZ - O });

const readable = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  return ((n >> 16) & 255) * 0.299 + ((n >> 8) & 255) * 0.587 + (n & 255) * 0.114 > 150 ? '#1d2230' : '#ffffff';
};

// ------------------------------------------------------------------ furniture

/** Chair convention: yaw 0 looks towards -z; an item at rot 0 faces +z. */
const yawOf = (rot: number) => Math.PI + (rot * Math.PI) / 2;

export interface Piece {
  props: PropDef[];
  booth?: BoothSlot;
  /** Tables people can be sent to for group discussions. */
  tables?: Array<[number, number]>;
}

/** One item of furniture as engine props, in world coordinates. */
export function itemPiece(item: BpItem, b: Pick<Blueprint, 'theme' | 'brand' | 'name'>): Piece {
  const t = THEMES[b.theme];
  const cx = item.x - O;
  const cz = item.z - O;
  const rotY = (item.rot * Math.PI) / 2;
  const cos = Math.round(Math.cos(rotY));
  const sin = Math.round(Math.sin(rotY));
  /** Item-local (its front is +z) to world. */
  const at = (x: number, z: number): [number, number] => [cx + x * cos + z * sin, cz - x * sin + z * cos];
  const rect = (x0: number, x1: number, z0: number, z1: number): Rect => {
    const [ax, az] = at(x0, z0);
    const [bx, bz] = at(x1, z1);
    return { minX: Math.min(ax, bx), maxX: Math.max(ax, bx), minZ: Math.min(az, bz), maxZ: Math.max(az, bz) };
  };
  const side = (['maxZ', 'maxX', 'minZ', 'minX'] as const)[item.rot];
  const back = (['minZ', 'minX', 'maxZ', 'maxX'] as const)[item.rot];
  const brand = b.brand.color;
  const chairColor = item.color ?? t.chair;
  const chair = (x: number, z: number, turn = 0, office = false): PropDef => {
    const [wx, wz] = at(x, z);
    return { type: 'chair', x: wx, z: wz, yaw: yawOf(item.rot) + turn, color: chairColor, office };
  };
  /** A chair looking at a point in item space. */
  const chairAt = (x: number, z: number, tx: number, tz: number) => chair(x, z, Math.atan2(tx - x, tz - z));
  /** A board on two posts, w wide, from y0 to y1, for signs to hang on. */
  const board = (w: number, y0: number, y1: number, color: string): PropDef[] => [
    { type: 'box', rect: rect(-w / 2, w / 2, -0.06, 0.06), top: y1, bottom: y0, color },
    ...[-1, 1].map((s): PropDef => ({ type: 'box', rect: rect(s * (w / 2 - 0.12) - 0.05, s * (w / 2 - 0.12) + 0.05, -0.05, 0.05), top: y0, color: t.frame, collide: false })),
  ];
  const faces = (off: number, make: (x: number, z: number, rotY: number) => PropDef): PropDef[] => [
    make(...at(0, off), rotY),
    make(...at(0, -off), rotY + Math.PI),
  ];

  switch (item.type) {
    case 'chair':
      return { props: [chair(0, 0)] };
    case 'chairRow':
      return { props: [-2.1, -1.26, -0.42, 0.42, 1.26, 2.1].map((x) => chair(x, 0)) };
    case 'armchair':
      return { props: [{ type: 'couch', rect: rect(-0.55, 0.55, -0.6, 0.6), back, color: item.color ?? brand }] };
    case 'couch':
      return { props: [{ type: 'couch', rect: rect(-1.5, 1.5, -0.6, 0.6), back, color: item.color ?? brand }] };
    case 'coffeeTable':
      return { props: [{ type: 'coffeeTable', rect: rect(-0.8, 0.8, -0.5, 0.5), color: item.color ?? t.wood }] };
    case 'highTable':
      return { props: [{ type: 'highTable', x: cx, z: cz }], tables: [[cx, cz]] };
    case 'roundTable':
      return {
        props: [
          { type: 'roundTable', x: cx, z: cz, r: 0.8 },
          ...[30, 90, 150, 210, 270, 330].map((deg) => {
            const a = (deg * Math.PI) / 180;
            return chairAt(Math.sin(a) * 1.25, Math.cos(a) * 1.25, 0, 0);
          }),
        ],
        tables: [[cx, cz]],
      };
    case 'meetingTable':
      return {
        props: [
          { type: 'box', rect: rect(-1.7, 1.7, -0.6, 0.6), top: 0.74, color: item.color ? shade(item.color, 0.35) : t.wood },
          ...[-1.1, 0, 1.1].flatMap((x) => [chair(x, -1.1, 0, true), chair(x, 1.1, Math.PI, true)]),
          chairAt(-2.15, 0, 0, 0),
          chairAt(2.15, 0, 0, 0),
        ],
      };
    case 'boardTable':
      return {
        props: [
          { type: 'box', rect: rect(-3.7, 3.7, -0.65, 0.65), top: 0.74, color: item.color ? shade(item.color, 0.2) : t.wood },
          ...[-3, -1.8, -0.6, 0.6, 1.8, 3].flatMap((x) => [chair(x, -1.12, 0, true), chair(x, 1.12, Math.PI, true)]),
          chairAt(-4.15, 0, 0, 0),
          chairAt(4.15, 0, 0, 0),
        ],
      };
    case 'desk':
      return { props: [{ type: 'box', rect: rect(-0.85, 0.85, 0.1, 0.8), top: 0.74, color: t.wood }, chair(0, -0.4, 0, true)] };
    case 'bar': {
      const [sx, sz] = at(0, 0.73);
      const text = item.text ?? 'BAR';
      return {
        props: [
          { type: 'bar', rect: rect(-2.8, 2.8, -0.5, 0.5), top: 1.1 },
          { type: 'plaque', text, color: readable('#7a6250'), x: sx, y: 0.62, z: sz, rotY, w: 3.6, h: 0.6, font: fit(text, 120) },
          ...[-2.6, 2.6].map((x): PropDef => ({ type: 'box', rect: rect(x - 0.04, x + 0.04, -0.04, 0.04), top: 2.5, color: t.frame, collide: false })),
          { type: 'box', rect: rect(-2.75, 2.75, -0.35, 0.35), top: 2.6, bottom: 2.48, color: item.color ?? brand, collide: false },
          ...([-1.8, -0.6, 0.6, 1.8].map((x, i): PropDef => ({ type: 'box', rect: rect(x - 0.06, x + 0.06, -0.06, 0.06), top: 1.5, bottom: 1.18, color: ['#6f9a85', '#a86b6b', '#c9a86a', '#5f7f9a'][i]!, collide: false }))),
        ],
      };
    }
    case 'coffeeCart': {
      const [ex, ez] = at(-0.45, 0);
      return {
        props: [
          { type: 'box', rect: rect(-1.15, 1.15, -0.35, 0.35), top: 0.92, color: item.color ?? t.wood },
          { type: 'espresso', x: ex, y: 0.92, z: ez, rotY },
          { type: 'box', rect: rect(0.35, 0.6, -0.12, 0.12), top: 1.12, bottom: 0.92, color: '#ffffff', collide: false },
          { type: 'box', rect: rect(0.72, 0.97, -0.12, 0.12), top: 1.04, bottom: 0.92, color: '#d08a5a', collide: false },
        ],
      };
    }
    case 'plant':
      return { props: [{ type: 'plant', x: cx, z: cz }] };
    case 'tree':
      return { props: [{ type: 'plant', x: cx, z: cz, size: 1.7 }] };
    case 'divider':
      return { props: [{ type: 'box', rect: rect(-1.5, 1.5, -0.06, 0.06), top: 1.6, color: item.color ?? t.wood }] };
    case 'lamp':
      return { props: [{ type: 'lamp', x: cx, z: cz, color: item.color }] };
    case 'festoon': {
      const posts = [-2.95, 2.95].map((x): PropDef => ({ type: 'box', rect: rect(x - 0.05, x + 0.05, -0.05, 0.05), top: 2.9, color: t.frame }));
      const [ax, az] = at(-2.95, 0);
      const [bx, bz] = at(2.95, 0);
      return { props: [...posts, { type: 'stringLights', from: [ax, 2.85, az], to: [bx, 2.85, bz], color: item.color }] };
    }
    case 'firePit':
      return { props: [{ type: 'firePit', x: cx, z: cz }] };
    case 'crate':
      return { props: [{ type: 'crate', x: cx, z: cz, size: 0.9, color: item.color }] };
    case 'arcade':
      return { props: [{ type: 'arcadeCabinet', x: cx, z: cz, rotY, color: item.color ?? brand }] };
    case 'redButton':
      return { props: [{ type: 'redButton', x: cx, z: cz }] };
    case 'mascot':
      return { props: [{ type: 'mascot', x: cx, z: cz }] };
    case 'kiosk':
      return { props: [{ type: 'kiosk', x: cx, z: cz, rotY }] };
    case 'relay':
      return { props: [{ type: 'relay', x: cx, z: cz, rotY, w: 3.4 }] };
    case 'neon': {
      const text = item.text ?? 'HELLO';
      return { props: [...board(3.8, 1.5, 2.65, '#1b1a26'), ...faces(0.08, (x, z, r) => ({ type: 'neon', text, color: item.color ?? brand, x, y: 2.075, z, rotY: r, w: 3.7, h: 0.925 }))] };
    }
    case 'sign': {
      const text = item.text ?? 'Welcome';
      const bg = item.color ?? t.ink;
      return { props: [...board(2.2, 1.35, 1.95, bg), ...faces(0.075, (x, z, r) => ({ type: 'plaque', text, color: readable(bg), x, y: 1.65, z, rotY: r, w: 2.1, h: 0.52, font: fit(text, 120) }))] };
    }
    case 'logo': {
      const bg = '#ffffff';
      return {
        props: [
          ...board(4.2, 1.3, 2.4, bg),
          ...faces(0.075, (x, z, r) => ({ type: 'logo', text: (b.brand.name || b.name).toUpperCase(), image: b.brand.logo, color: brand, x, y: 1.85, z, rotY: r, w: 4, h: 1 })),
        ],
      };
    }
    case 'sponsor':
      return {
        props: [
          ...board(4.2, 1.3, 2.4, '#2a2d38'),
          ...faces(0.075, (x, z, r) => ({ type: 'banner', role: 'sponsor', lines: b.brand.line ? [b.brand.line.toUpperCase().slice(0, 26)] : ['YOUR SPONSOR', 'HERE'], bg: brand, fg: readable(brand), x, y: 1.85, z, rotY: r, w: 4.08, h: 1.02 })),
        ],
      };
    case 'boothS':
    case 'boothM':
    case 'boothL':
      return { props: [], booth: { id: item.id, size: itemSpec(item.type).booth!, x: cx, z: cz, facing: side } };
  }
}

/** A canvas font that keeps longer wording inside a sign. */
function fit(text: string, max: number): string {
  return `800 ${Math.min(max, Math.floor(1500 / Math.max(8, text.length)))}px "Trebuchet MS", system-ui, sans-serif`;
}

// ------------------------------------------------------------------- the venue

export interface CompileOptions {
  /** The id the venue goes by; a saved venue's id. */
  id?: string;
  /** For the builder's model view: walls cut low, no ceilings, scenery or furniture. */
  cutaway?: boolean;
}

/** Rough comfortable capacity, for the picker and the builder. */
export function comfortableFor(b: Pick<Blueprint, 'rooms'>): number {
  const m2 = b.rooms.reduce((n, r) => n + (r.kind === 'hall' ? r.w * (r.d - 6) : r.w * r.d) / (r.kind === 'private' ? 4 : 5), 0);
  return Math.max(10, Math.round(m2 / 10) * 10);
}

export function compileBlueprint(b: Blueprint, opts: CompileOptions = {}): VenueDef {
  const t = THEMES[b.theme];
  const cut = Boolean(opts.cutaway);
  const CUT = 1;
  const j = joinRooms(b);
  const clear = keepClear(b, j);
  // Never build something that would block a doorway or stand in a wall, whatever the blueprint says.
  const good: BpItem[] = [];
  for (const i of b.items) if (!itemProblem(b, i, clear, good)) good.push(i);
  const items = cut ? [] : good;
  const props: PropDef[] = [];

  const styleFor = (id: WallId, hall: boolean): WallStyle => {
    const solid = hall ? t.hallWall : t.wall;
    if (id === 'solid') return solid;
    if (cut && id !== 'rail') return { type: 'plain', color: '#bcd9e2' };
    if (id === 'glass') return { type: 'glass' };
    if (id === 'rail') return { type: 'rail', color: t.rail };
    return { type: 'window', frame: t.frame, sill: solid.type === 'panel' ? solid.base : solid.type === 'plain' ? solid.color : t.frame };
  };
  const heightOf = (r: BpRoom) => (r.kind === 'hall' ? hallPlan(r).height : ROOM_H);
  const seen = (h: number) => (cut ? Math.min(h, CUT) : h);

  const runs = new Map<string, WallRun[]>(b.rooms.map((r) => [r.id, []]));
  const run = (r: BpRoom, side: Side, span: [number, number], style: WallStyle, height: number, gap?: [number, number] | null, lintel?: number) =>
    runs.get(r.id)!.push({
      side,
      // A touch longer than its stretch, so corners close.
      span: [span[0] - O - WALL_T / 2, span[1] - O + WALL_T / 2],
      center: true,
      thick: WALL_T,
      height: seen(height),
      style,
      ...(gap ? { doors: [[gap[0] - O, gap[1] - O]] as Array<[number, number]> } : {}),
      ...(lintel !== undefined && !cut ? { lintel } : {}),
    });

  // Shared walls: the taller room builds them, so there's never a gap up into the hall.
  for (const x of j.joins) {
    const owner = heightOf(x.b) > heightOf(x.a) ? x.b : x.a;
    const side = owner === x.a ? x.side : ({ minX: 'maxX', maxX: 'minX', minZ: 'maxZ', maxZ: 'minZ' } as const)[x.side];
    const hall = owner.kind === 'hall';
    const pod = [x.a, x.b].find((r) => r.kind === 'private');
    const openAir = !t.ceiling && !pod;
    const wall: WallId = hall ? (openAir && side !== 'minZ' ? 'rail' : 'solid') : pod ? (x.a.kind === 'private' && x.b.kind === 'private' ? 'solid' : 'glass') : openAir ? 'rail' : 'solid';
    const h = hall && wall === 'solid' ? heightOf(owner) : ROOM_H;
    run(owner, side, x.span, styleFor(wall, hall), h, x.gap, x.mode === 'open' ? ROOM_H - 0.4 : 2.45);
    if (x.gap && x.mode === 'door' && !cut && wall !== 'rail') {
      // What's through the doorway, on both sides of it.
      const mid = (x.gap[0] + x.gap[1]) / 2 - O;
      const at = x.at - O;
      const y = wall === 'glass' ? ROOM_H - 0.3 : 2.85;
      const w = Math.min(3.2, x.gap[1] - x.gap[0] + 0.6);
      for (const [into, s] of [[x.b, x.side], [x.a, ({ minX: 'maxX', maxX: 'minX', minZ: 'maxZ', maxZ: 'minZ' } as const)[x.side]]] as const) {
        const outwards = s === 'minX' || s === 'minZ' ? 1 : -1;
        const text = into.label.toUpperCase();
        const off = at + outwards * (WALL_T / 2 + 0.02);
        const rotY = alongX(s) ? (outwards > 0 ? 0 : Math.PI) : outwards > 0 ? Math.PI / 2 : -Math.PI / 2;
        const ink = wall === 'glass' ? '#ffffff' : hall && b.theme !== 'daylight' && b.theme !== 'garden' ? readableOn(t.hallWall) : readableOn(t.wall);
        props.push({ type: 'plaque', text, color: ink, x: alongX(s) ? mid : off, y, z: alongX(s) ? off : mid, rotY, w, h: w / 6, font: fit(text, 110) });
      }
    }
  }

  // Outside walls: whatever stretch of a side no neighbour touches.
  for (const r of b.rooms) {
    const rect = roomRect(r);
    for (const side of ['minX', 'maxX', 'minZ', 'maxZ'] as const) {
      const [from, to] = alongX(side) ? [rect.minX, rect.maxX] : [rect.minZ, rect.maxZ];
      const taken = j.joins
        .filter((x) => (x.a.id === r.id && x.side === side) || (x.b.id === r.id && x.side === ({ minX: 'maxX', maxX: 'minX', minZ: 'maxZ', maxZ: 'minZ' } as const)[side]))
        .map((x) => x.span)
        .sort((p, q) => p[0] - q[0]);
      let at = from;
      const wanted = r.wall ?? (r.kind === 'private' && !t.ceiling ? 'solid' : t.outside);
      const hall = r.kind === 'hall';
      // The stage end holds the screen up, and a whiteboard needs a wall to hang on.
      const holds = (hall && side === 'minZ') || j.boards[r.id] === side;
      const id: WallId = holds && wanted !== 'glass' ? 'solid' : hall && side === 'minZ' ? 'solid' : wanted;
      const stretch = (s0: number, s1: number) => run(r, side, [s0, s1], styleFor(id, hall), heightOf(r));
      for (const [s0, s1] of taken) {
        if (s0 > at) stretch(at, s0);
        at = Math.max(at, s1);
      }
      if (to > at) stretch(at, to);
    }
  }

  const rooms: RoomDef[] = b.rooms.map((r) => {
    const hall = r.kind === 'hall' ? hallPlan(r) : null;
    const floorId = r.floor ?? t.floors[r.kind];
    const def: RoomDef = {
      id: r.id,
      label: r.label,
      kind: r.kind === 'social' ? 'networking' : r.kind === 'private' ? 'breakout' : r.kind,
      rect: shift(roomRect(r)),
      height: hall ? hall.height : cut ? CUT : ROOM_H,
      floor: floorId === 'brand' ? { type: 'carpet', a: shade(b.brand.color, -0.25), b: shade(b.brand.color, -0.1), tile: 3 } : t.floor[floorId],
      walls: t.wall,
      sides: {},
      runs: runs.get(r.id)!,
    };
    if (hall) {
      const cx = r.x + r.w / 2 - O;
      def.stage = {
        rect: shift(hall.stage),
        top: hall.top,
        steps: hall.steps.map((x) => x - O),
        podium: shift(hall.podium),
        screen: { width: hall.screenWidth, x: cx, bottom: 1.4 },
        apron: shift(hall.apron),
        color: shade(t.wood, -0.35),
        ...(t.ceiling && !cut ? { ceiling: shade(t.ceiling.color, -0.35) } : {}),
        ...(hall.seats ? { seats: { z0: hall.seats.z0 - O, rows: hall.seats.rows, dz: hall.seats.dz, blocks: hall.seats.blocks.map(([p, q]) => [p - O, q - O] as [number, number]), color: t.seat, back: shade(t.seat, -0.2) } } : {}),
        idleBrand: { title: b.brand.name || b.name, line: b.brand.line, color: b.brand.color, image: b.brand.logo },
      };
    }
    if (r.kind === 'private') {
      const side = j.boards[r.id]!;
      const c = def.rect;
      // The chairperson stands beside the board, looking into the room.
      const [mx, mz] = [(c.minX + c.maxX) / 2, (c.minZ + c.maxZ) / 2];
      const IN = 0.75;
      const lead = side === 'minZ' ? { x: mx, z: c.minZ + IN, yaw: Math.PI } : side === 'maxZ' ? { x: mx, z: c.maxZ - IN, yaw: 0 } : side === 'minX' ? { x: c.minX + IN, z: mz, yaw: -Math.PI / 2 } : { x: c.maxX - IN, z: mz, yaw: Math.PI / 2 };
      def.breakout = { capacity: Math.max(2, Math.floor((r.w * r.d) / 3)), board: side, table: false, inset: WALL_T / 2 + 0.01, lead };
    }
    return def;
  });

  const booths: BoothSlot[] = [];
  const groupTables: Array<[number, number]> = [];
  for (const i of items) {
    const piece = itemPiece(i, b);
    props.push(...piece.props);
    if (piece.booth) booths.push(piece.booth);
    if (piece.tables) groupTables.push(...piece.tables);
  }

  const plan = b.rooms.map(roomRect).reduce((p, r) => ({ minX: Math.min(p.minX, r.minX), maxX: Math.max(p.maxX, r.maxX), minZ: Math.min(p.minZ, r.minZ), maxZ: Math.max(p.maxZ, r.maxZ) }));
  const around = shift(plan);
  if (!cut) {
    if (t.ceiling) for (const r of b.rooms) if (r.kind !== 'hall') props.push({ type: 'ceiling', rect: shift(roomRect(r)), y: ROOM_H, color: t.ceiling.color, panel: t.ceiling.panel });
    if (t.scenery === 'park') props.push({ type: 'sciencePark', around });
    if (t.scenery === 'stars') props.push({ type: 'stars' });
    if (t.scenery === 'city') {
      const D = 85;
      props.push(
        { type: 'skyline', side: 'minZ', z: -D, minX: -D * 1.4, maxX: D * 1.4 },
        { type: 'skyline', side: 'maxZ', z: D, minX: -D * 1.4, maxX: D * 1.4 },
        { type: 'skyline', side: 'minX', z: -D, minX: -D, maxX: D },
        { type: 'skyline', side: 'maxX', z: D, minX: -D, maxX: D },
        { type: 'box', rect: { minX: -200, maxX: 200, minZ: -200, maxZ: 200 }, top: -6, bottom: -6.2, color: shade(t.sky.bottom, -0.7), collide: false },
      );
    }
  }

  // Places for bots, group discussions and the flythrough: open floor, well spread, social rooms first.
  const solid = [...good.map((i) => grow(itemRect(i), 0.45)), ...clear.filter((c) => c.why === 'the stage' || c.why === 'the rows of seats').map((c) => c.rect)];
  const order = { social: 0, expo: 1, private: 2, hall: 3 } as const;
  const waypoints: Array<[number, number]> = [];
  for (const r of [...b.rooms].sort((p, q) => order[p.kind] - order[q.kind])) {
    let n = 0;
    const [nx, nz] = [Math.max(1, Math.round(r.w / 5)), Math.max(1, Math.round(r.d / 5))];
    for (let a = 0; a < nx && n < 6; a++) {
      for (let c = 0; c < nz && n < 6; c++) {
        const [px, pz] = [r.x + ((a + 0.5) * r.w) / nx, r.z + ((c + 0.5) * r.d) / nz];
        for (const [dx, dz] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1.5, 1.5], [-1.5, 1.5], [1.5, -1.5], [-1.5, -1.5]] as const) {
          const spot = { minX: px + dx - 0.4, maxX: px + dx + 0.4, minZ: pz + dz - 0.4, maxZ: pz + dz + 0.4 };
          if (spot.minX < r.x + 0.4 || spot.maxX > r.x + r.w - 0.4 || spot.minZ < r.z + 0.4 || spot.maxZ > r.z + r.d - 0.4 || solid.some((s) => overlaps(s, spot))) continue;
          waypoints.push([px + dx - O, pz + dz - O]);
          n++;
          break;
        }
      }
    }
  }
  if (!waypoints.length) waypoints.push([b.spawn.x - O, b.spawn.z - O]);

  const [sx, sz] = [b.spawn.x - O, b.spawn.z - O];
  const social = b.rooms.find((r) => r.kind === 'social') ?? b.rooms.find((r) => r.kind === 'expo') ?? b.rooms[0]!;
  return {
    id: opts.id ?? 'custom',
    name: b.name,
    tagline: THEMES[b.theme].name,
    suits: 'Made in the venue builder',
    tier: 'premium',
    delegates: { min: 2, max: comfortableFor(b) },
    sky: t.sky,
    light: t.light,
    rooms,
    props,
    booths,
    groupTables: groupTables.length ? groupTables : waypoints.slice(0, 6),
    spawn: { rect: { minX: sx - 0.6, maxX: sx + 0.6, minZ: sz - 0.6, maxZ: sz + 0.6 }, yaw: yawOf(b.spawn.rot) },
    waypoints,
    defaultZone: social.id,
  };
}

function readableOn(w: WallStyle): string {
  return readable(w.type === 'plain' ? w.color : w.type === 'panel' ? w.base : '#333333');
}
