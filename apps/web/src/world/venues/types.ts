/**
 * Venues as data. A venue is a list of rooms (with walls, doors and floors),
 * one main hall with a stage, breakout rooms, networking furniture, exhibitor
 * booth slots and props. `buildVenue(def)` in ./build.ts turns one of these
 * into meshes, collision boxes and zones. See docs/VENUES.md.
 *
 * Coordinates are metres on the floor plan: x left to right, z towards the
 * viewer. Main halls always face +z: the stage and screen are at the hall's
 * minZ end and the audience sits towards maxZ.
 */

export interface Rect {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export type RoomKind = 'networking' | 'expo' | 'hall' | 'breakout';
export type Side = 'minX' | 'maxX' | 'minZ' | 'maxZ';

export type FloorStyle =
  | { type: 'checker'; a: string; b: string; tile?: number }
  | { type: 'carpet'; a: string; b: string; tile?: number }
  | { type: 'plain'; color: string }
  | { type: 'boards'; a: string; b: string; tile?: number }
  | { type: 'none' };

export type WallStyle =
  | { type: 'panel'; base: string; stripe: string }
  | { type: 'plain'; color: string }
  | { type: 'glass' }
  | { type: 'rail'; color: string }
  /** An outside wall that is mostly window: a sill, floor-to-ceiling glass with mullions, and a header. */
  | { type: 'window'; frame: string; sill: string };

export interface WallSide {
  /** Gaps in the wall, as [from, to] along the wall (x for minZ/maxZ sides, z for minX/maxX). */
  doors?: Array<[number, number]>;
  /** Wall height; defaults to the room's height. */
  height?: number;
  /** Put the wall on the room's edge (a wall shared with the next room) instead of just outside it. */
  center?: boolean;
  /** Fill above doorways from this height up to the wall's top. */
  lintel?: number;
  style?: WallStyle;
  /** Wall thickness in metres (default 0.5); cubicle partitions are thin. */
  thick?: number;
  /** Build the wall only along this stretch of the side, [from, to]; default the whole side. */
  span?: [number, number];
}

/** One stretch of wall on one side of a room, for rooms whose sides are shared with several neighbours. */
export interface WallRun extends WallSide {
  side: Side;
}

export interface StageDef {
  /** Raised platform. Its minZ must be the hall's minZ. */
  rect: Rect;
  top: number;
  /** x centres of the steps up the front of the stage. */
  steps: number[];
  /** The lectern. The presenter stands just behind it (towards minZ). */
  podium: Rect;
  screen: { width: number; x?: number; bottom?: number };
  /** Where the velvet rope keeps a restricted audience back from. */
  apron: Rect;
  /** Rows of seats: each row is a cushion you can hop onto with a backrest behind. */
  seats?: { z0: number; rows: number; dz: number; blocks: Array<[number, number]>; color?: string; back?: string };
  color?: string;
  /** Ceiling with light strips over the hall. */
  ceiling?: string;
  idleText?: string;
  /** Whose event it is, on the idle big screen. Default: Mingle's own card. */
  idleBrand?: { title: string; line: string; color: string; image?: string };
}

export interface BreakoutDef {
  capacity: number;
  /** The wall the whiteboard hangs on. */
  board: Side;
  /** A table and rug in the middle. */
  table?: boolean;
  rug?: string;
  /** Whiteboard and screen sizes (width in metres) and how high their bottom edge hangs. Default: as big as fits, up to 2.9 m, at 1.85 m centre. */
  boardWidth?: number;
  screenWidth?: number;
  panelBottom?: number;
  /** Text on the idle screen; rooms that share one (cubicles) share the texture. */
  idleLabel?: string;
  /**
   * The chairperson's spot, like the podium's presenter ring: a glowing ring
   * where whoever calls a meeting in this room stands, facing `yaw`.
   */
  lead?: { x: number; z: number; yaw: number };
  /** How far the board wall's face is from the room's edge. Worked out from `sides` when left out. */
  inset?: number;
}

export interface RoomDef {
  id: string;
  label: string;
  kind: RoomKind;
  rect: Rect;
  height: number;
  floor: FloorStyle;
  walls: WallStyle;
  /** Which sides get a wall. A side left out has none (open, or built by the neighbouring room). */
  sides: Partial<Record<Side, WallSide>>;
  /** More walls, a stretch at a time (saved venues from the builder use these instead of `sides`). */
  runs?: WallRun[];
  stage?: StageDef;
  breakout?: BreakoutDef;
  /** Door sign over the first door of this side. */
  sign?: { side: Side; text: string };
}

export type PropDef =
  | { type: 'highTable'; x: number; z: number; snack?: boolean }
  | { type: 'plant'; x: number; z: number; size?: number }
  | { type: 'bar'; rect: Rect; top?: number; shelf?: Rect; sign?: { text: string; x: number; y: number; z: number; rotY: number; w?: number } }
  | { type: 'couch'; rect: Rect; back: Side; color?: string }
  | { type: 'mascot'; x: number; z: number }
  | { type: 'box'; rect: Rect; top: number; bottom?: number; color: string; collide?: boolean }
  | { type: 'plaque'; text: string; x: number; y: number; z: number; rotY?: number; w: number; h: number; color: string; font?: string }
  | { type: 'banner'; role?: 'sponsor'; lines: string[]; bg: string; fg: string; x: number; y: number; z: number; rotY?: number; w: number; h: number }
  | { type: 'logo'; text: string; image?: string; color: string; x: number; y: number; z: number; rotY?: number; w: number; h: number }
  | { type: 'light'; kind: 'point'; color: string; intensity: number; distance: number; x: number; y: number; z: number }
  | { type: 'firePit'; x: number; z: number }
  | { type: 'stringLights'; from: [number, number, number]; to: [number, number, number]; color?: string }
  | { type: 'crate'; x: number; z: number; size?: number; color?: string }
  | { type: 'skyline'; z: number; minX: number; maxX: number; side?: 'minZ' | 'maxZ' | 'minX' | 'maxX' }
  | { type: 'worldMap'; x: number; y: number; z: number; rotY?: number; w: number }
  | { type: 'redButton'; x: number; z: number }
  | { type: 'arcadeCabinet'; x: number; z: number; rotY?: number; color: string }
  | { type: 'neon'; text: string; color: string; x: number; y: number; z: number; rotY?: number; w: number; h: number }
  | { type: 'highScore'; x: number; y: number; z: number; rotY?: number; w: number }
  | { type: 'kiosk'; x: number; z: number; rotY?: number }
  /** A chair you can sit on (right-click or tap it). `yaw` is the way the sitter faces. */
  | { type: 'chair'; x: number; z: number; yaw: number; color?: string; office?: boolean }
  | { type: 'roundTable'; x: number; z: number; r: number; color?: string }
  /** A low coffee table. */
  | { type: 'coffeeTable'; rect: Rect; color?: string }
  /** Ceiling over a rectangle, with light panels. */
  | { type: 'ceiling'; rect: Rect; y: number; color?: string; panel?: string }
  /** The view through the windows: lawns, paths, trees, a lake and modern lab buildings around the building's footprint. */
  | { type: 'sciencePark'; around: Rect; seed?: number }
  /** An espresso machine on a counter. */
  | { type: 'espresso'; x: number; y: number; z: number; rotY?: number }
  /** A freestanding screen showing whatever the big screen shows. */
  | { type: 'relay'; x: number; z: number; rotY?: number; w: number }
  /** A floor lamp: a glowing globe on a pole. */
  | { type: 'lamp'; x: number; z: number; color?: string }
  /** Stars all around, for venues in orbit. */
  | { type: 'stars'; seed?: number };

/** An exhibitor booth slot. The booth opens onto the side it faces. */
export interface BoothSlot {
  id: string;
  size: 'S' | 'M' | 'L';
  x: number;
  z: number;
  /** Which way the open front faces. */
  facing: 'minZ' | 'maxZ' | 'minX' | 'maxX';
  /** Arcade cabinets: the TV is the cabinet screen and the table is the control deck. */
  style?: 'stand' | 'cabinet';
}

export interface VenueDef {
  /** Stable forever: stored on events. */
  id: string;
  name: string;
  tagline: string;
  /** Who it suits, for the venue picker. */
  suits: string;
  tier: 'free' | 'standard' | 'premium';
  delegates: { min: number; max: number };
  /** Outdoor venues have a sky instead of a dark ceiling. */
  sky: { top: string; mid: string; bottom: string; fog: string; fogNear?: number; fogFar?: number };
  light: { sky: string; ground: string; intensity: number; sun: string; sunIntensity: number };
  rooms: RoomDef[];
  props: PropDef[];
  booths?: BoothSlot[];
  /** Discussion-group tables, in the order groups are assigned. */
  groupTables: Array<[number, number]>;
  /** People spawn somewhere in here, facing yaw. */
  spawn: { rect: Rect; yaw: number };
  /** Extra points of interest for bots and the landing flythrough (tables and room centres are added automatically). */
  waypoints?: Array<[number, number]>;
  /** The lowest-priority zone: where you are when you are in no room. */
  defaultZone: string;
}
