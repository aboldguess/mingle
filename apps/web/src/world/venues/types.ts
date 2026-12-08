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

export type WallStyle = { type: 'panel'; base: string; stripe: string } | { type: 'plain'; color: string } | { type: 'glass' } | { type: 'rail'; color: string };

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
}

export interface BreakoutDef {
  capacity: number;
  /** The wall the whiteboard hangs on. */
  board: Side;
  /** A table and rug in the middle. */
  table?: boolean;
  rug?: string;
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
  | { type: 'logo'; text: string; color: string; x: number; y: number; z: number; rotY?: number; w: number; h: number }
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
  | { type: 'kiosk'; x: number; z: number; rotY?: number };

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
