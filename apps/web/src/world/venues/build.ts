import * as THREE from 'three';
import { banner, canvasTexture, carpet, checkerFloor, neonSign, plaque, wallPanel } from '../textures';
import type { BoothSlot, PropDef, Rect, RoomDef, Side, StageDef, VenueDef, WallSide, WallStyle } from './types';
import { venueZones, type Zone, type ZoneKind } from './zones';

/**
 * Turns a VenueDef into meshes, collision boxes and zones. Each building block
 * (room shell, main hall, breakout room, networking furniture, props) is one
 * function here, so a new venue is a new data file and nothing else.
 */

/** Axis-aligned box on the floor plan. Things you can bump into or stand on. */
export interface Box extends Rect {
  /** Height of the top surface. Walls use a big number. */
  top: number;
}

export type { Zone, ZoneKind } from './zones';

export interface Branding {
  name: string;
  sponsor: string;
  color: string;
}

export interface Board {
  canvas: HTMLCanvasElement;
  texture: THREE.CanvasTexture;
  x: number;
  z: number;
  label: string;
  /** The slide screen hanging beside the whiteboard; its material map is swapped for a deck. */
  screen: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  screenIdle: THREE.Texture;
}

/** A booth slot as built: where it is and the meshes the booth code dresses. */
export interface BuiltBooth {
  slot: BoothSlot;
  /** Centre of the footprint. */
  x: number;
  z: number;
  /** Footprint on the floor. */
  rect: Rect;
  /** Rotation that turns booth-local +z (the open front) to face the aisle. */
  rotY: number;
  /** Everything belonging to this booth, in booth-local coordinates. */
  root: THREE.Group;
  tv: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  fascia: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  /** Plinths for 3D models, in booth-local coordinates (top centre). */
  plinths: THREE.Vector3[];
  /** Where a visitor stands to look at the booth (world coordinates). */
  front: THREE.Vector2;
}

export interface Venue {
  def: VenueDef;
  group: THREE.Group;
  boxes: Box[];
  /** The main hall's giant screen; its material map is swapped for live video. */
  screen: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  screenIdle: THREE.Texture;
  /** The presenter's confidence monitor set into the podium desk: mirrors the big screen. */
  podiumMonitor: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  /** The main hall's stage, podium and the area the velvet rope closes off. */
  stage: { hall: string; rect: Rect; top: number; apron: Rect; presenterSpot: THREE.Vector2 };
  zoneAt(x: number, z: number, feetY: number): Zone;
  kindOf(zone: Zone | null | undefined): ZoneKind | null;
  labelOf(zone: Zone): string;
  spawnPoint(): { x: number; z: number; yaw: number };
  /** Points of interest bots and the landing flythrough wander between. */
  waypoints: THREE.Vector2[];
  /** Floor plan outline for the minimap. */
  plan: Rect;
  rooms: Array<{ id: string; label: string; kind: RoomDef['kind']; rect: Rect }>;
  /** Shared whiteboards (each with a slide screen beside it), one per breakout room, keyed by room id. */
  boards: Record<string, Board>;
  /** Discussion-group tables, in the order groups are assigned. */
  groupTables: THREE.Vector2[];
  booths: BuiltBooth[];
  /** Matchmaking kiosks, for the "Wingmate" prompt when you walk up to one. */
  kiosks: THREE.Vector2[];
  sky: VenueDef['sky'];
  setBranding(b: Branding | null): void;
  setStageRope(up: boolean): void;
  /** Animated props (fire pits flicker, cabinets glow). */
  tick(dt: number): void;
}

export const BOARD_W = 1024;
export const BOARD_H = 576;
const WALL = 0.5;
const BIG = 100;

const toonRamp = (() => {
  const data = new Uint8Array([90, 170, 255]);
  const tex = new THREE.DataTexture(data, data.length, 1, THREE.RedFormat);
  tex.minFilter = tex.magFilter = THREE.NearestFilter;
  tex.needsUpdate = true;
  return tex;
})();

export function toon(color: THREE.ColorRepresentation, extra: Partial<THREE.MeshToonMaterialParameters> = {}) {
  return new THREE.MeshToonMaterial({ color, gradientMap: toonRamp, ...extra });
}


export function buildVenue(def: VenueDef): Venue {
  const group = new THREE.Group();
  group.name = `venue:${def.id}`;
  const boxes: Box[] = [];
  const tickers: Array<(dt: number) => void> = [];

  const addBox = (b: Box, material: THREE.Material | null, opts: { bottom?: number; visualTop?: number; collide?: boolean } = {}) => {
    if (opts.collide !== false) boxes.push(b);
    if (!material) return null;
    const bottom = opts.bottom ?? 0;
    const top = opts.visualTop ?? b.top;
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(b.maxX - b.minX, top - bottom, b.maxZ - b.minZ), material);
    mesh.position.set((b.minX + b.maxX) / 2, (top + bottom) / 2, (b.minZ + b.maxZ) / 2);
    group.add(mesh);
    return mesh;
  };
  const ctx: Ctx = { group, boxes, addBox, tickers };

  // ---------- Rooms ----------
  const glass = new THREE.MeshPhysicalMaterial({ color: '#cfe3ea', transparent: true, opacity: 0.22, roughness: 0.1, metalness: 0, depthWrite: false });
  const frameMat = toon('#8a8f99');
  const boards: Record<string, Board> = {};
  let screen: Venue['screen'] | null = null;
  let screenIdle: THREE.Texture | null = null;
  let podiumMonitor: Venue['podiumMonitor'] | null = null;
  let rope: THREE.Group | null = null;

  for (const room of def.rooms) {
    buildFloor(ctx, room);
    for (const side of Object.keys(room.sides) as Side[]) buildWall(ctx, room, side, room.sides[side]!, glass, frameMat);
    if (room.sign) buildDoorSign(ctx, room);
    if (room.stage) {
      const built = buildHall(ctx, room, room.stage, def);
      screen = built.screen;
      screenIdle = built.screenIdle;
      podiumMonitor = built.podiumMonitor;
      rope = built.rope;
    }
    if (room.breakout) boards[room.id] = buildBreakout(ctx, room, frameMat, def.rooms);
  }
  if (!screen || !screenIdle || !podiumMonitor || !rope) throw new Error(`Venue ${def.id} needs a main hall with a stage`);

  // ---------- Props ----------
  const brandSigns: { logo: Array<{ mat: THREE.MeshBasicMaterial; def: Extract<PropDef, { type: 'logo' }> }>; sponsor: Array<{ mat: THREE.MeshToonMaterial; def: Extract<PropDef, { type: 'banner' }> }> } = { logo: [], sponsor: [] };
  const kiosks: THREE.Vector2[] = [];
  for (const p of def.props) buildProp(ctx, p, brandSigns, kiosks);

  // ---------- Booths ----------
  const booths = (def.booths ?? []).map((slot) => buildBoothShell(ctx, slot));

  // ---------- Lights ----------
  group.add(new THREE.HemisphereLight(def.light.sky, def.light.ground, def.light.intensity));
  const sun = new THREE.DirectionalLight(def.light.sun, def.light.sunIntensity);
  sun.position.set(8, 20, 12);
  group.add(sun);

  // ---------- Zones ----------
  const zones = venueZones(def);
  const rooms = def.rooms.map((r) => ({ id: r.id, label: r.label, kind: r.kind, rect: r.rect }));
  const st: Venue['stage'] = { ...zones.stage, presenterSpot: new THREE.Vector2(zones.stage.presenterSpot.x, zones.stage.presenterSpot.y) };
  const { zoneAt, kindOf, labelOf, plan } = zones;

  const tables = def.props.filter((p): p is Extract<PropDef, { type: 'highTable' }> => p.type === 'highTable');
  const waypoints = [
    ...tables.map((t) => new THREE.Vector2(t.x + 1.1, t.z + 0.4)),
    ...booths.map((b) => b.front.clone()),
    ...(def.waypoints ?? []).map(([x, z]) => new THREE.Vector2(x, z)),
  ];

  const spawnPoint = () => ({
    x: def.spawn.rect.minX + Math.random() * (def.spawn.rect.maxX - def.spawn.rect.minX),
    z: def.spawn.rect.minZ + Math.random() * (def.spawn.rect.maxZ - def.spawn.rect.minZ),
    yaw: def.spawn.yaw,
  });

  const logoFont = (name: string) => (name.length > 12 ? `800 ${Math.max(56, Math.floor(1350 / name.length))}px "Trebuchet MS", system-ui, sans-serif` : '800 150px "Trebuchet MS", system-ui, sans-serif');
  const setBranding = (b: Branding | null) => {
    for (const { mat, def: d } of brandSigns.logo) {
      mat.map?.dispose();
      const name = b?.name.trim().toUpperCase().slice(0, 28) || d.text;
      mat.map = plaque(name, b?.color || d.color, 1024, 256, logoFont(name));
      mat.needsUpdate = true;
    }
    for (const { mat, def: d } of brandSigns.sponsor) {
      mat.map?.dispose();
      mat.map = b?.sponsor.trim() ? banner(['WITH THANKS TO', b.sponsor.trim().toUpperCase().slice(0, 22)], b.color || d.bg, '#ffffff') : banner(d.lines, d.bg, d.fg);
      mat.needsUpdate = true;
    }
  };

  return {
    def,
    group,
    boxes,
    screen,
    screenIdle,
    podiumMonitor,
    stage: st,
    zoneAt,
    kindOf,
    labelOf,
    spawnPoint,
    waypoints,
    plan,
    rooms,
    boards,
    groupTables: def.groupTables.map(([x, z]) => new THREE.Vector2(x, z)),
    booths,
    kiosks,
    sky: def.sky,
    setBranding,
    setStageRope: (up) => (rope!.visible = up),
    tick: (dt) => {
      for (const t of tickers) t(dt);
    },
  };
}

interface Ctx {
  group: THREE.Group;
  boxes: Box[];
  addBox: (b: Box, material: THREE.Material | null, opts?: { bottom?: number; visualTop?: number; collide?: boolean }) => THREE.Mesh | null;
  tickers: Array<(dt: number) => void>;
}

// ------------------------------------------------------------------ shell

function buildFloor({ group }: Ctx, room: RoomDef) {
  const f = room.floor;
  if (f.type === 'none') return;
  const w = room.rect.maxX - room.rect.minX;
  const d = room.rect.maxZ - room.rect.minZ;
  let mat: THREE.Material;
  if (f.type === 'plain') mat = toon(f.color);
  else {
    const tex = f.type === 'checker' ? checkerFloor(f.a, f.b, 8) : f.type === 'carpet' ? carpet(f.a, f.b) : boards(f.a, f.b);
    const tile = f.tile ?? 4;
    tex.repeat.set(w / tile, d / tile);
    mat = toon('#ffffff', { map: tex });
  }
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(w, d), mat);
  floor.rotation.x = -Math.PI / 2;
  floor.position.set((room.rect.minX + room.rect.maxX) / 2, room.kind === 'breakout' ? 0.005 : 0, (room.rect.minZ + room.rect.maxZ) / 2);
  group.add(floor);
}

function wallMaterial(style: WallStyle, length: number, glass: THREE.Material): THREE.Material {
  if (style.type === 'glass') return glass;
  if (style.type === 'plain' || style.type === 'rail') return toon(style.color);
  const tex = wallPanel(style.base, style.stripe);
  tex.repeat.set(Math.max(1, Math.round(length / 5)), 1);
  return toon('#ffffff', { map: tex });
}

function buildWall({ group, addBox }: Ctx, room: RoomDef, side: Side, spec: WallSide, glass: THREE.Material, frameMat: THREE.Material) {
  const r = room.rect;
  const style = spec.style ?? room.walls;
  const isGlass = style.type === 'glass';
  const isRail = style.type === 'rail';
  const thick = isGlass ? 0.12 : isRail ? 0.15 : WALL;
  const height = isRail ? 1.1 : (spec.height ?? room.height);
  const alongX = side === 'minZ' || side === 'maxZ';
  const outside = !spec.center && !isGlass && !isRail;
  // The wall's span along its length, and its band across.
  const ext = outside ? WALL : 0;
  const from = (alongX ? r.minX : r.minZ) - ext;
  const to = (alongX ? r.maxX : r.maxZ) + ext;
  const edge = side === 'minX' ? r.minX : side === 'maxX' ? r.maxX : side === 'minZ' ? r.minZ : r.maxZ;
  const sign = side === 'minX' || side === 'minZ' ? -1 : 1;
  const [b0, b1] = outside ? (sign < 0 ? [edge - thick, edge] : [edge, edge + thick]) : [edge - thick / 2, edge + thick / 2];
  const mat = wallMaterial(style, to - from, glass);
  const doors = [...(spec.doors ?? [])].sort((a, b) => a[0] - b[0]);
  const segs: Array<[number, number]> = [];
  let at = from;
  for (const [d0, d1] of doors) {
    if (d0 > at) segs.push([at, d0]);
    at = Math.max(at, d1);
  }
  if (to > at) segs.push([at, to]);
  const box = (s0: number, s1: number, top: number): Box => (alongX ? { minX: s0, maxX: s1, minZ: b0, maxZ: b1, top } : { minX: b0, maxX: b1, minZ: s0, maxZ: s1, top });
  for (const [s0, s1] of segs) {
    addBox(box(s0, s1, BIG), mat, { visualTop: height });
    if (isGlass || isRail) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(alongX ? s1 - s0 + 0.02 : thick + 0.02, 0.08, alongX ? thick + 0.02 : s1 - s0 + 0.02), isRail ? toon(style.color) : frameMat);
      rail.position.set(alongX ? (s0 + s1) / 2 : (b0 + b1) / 2, height, alongX ? (b0 + b1) / 2 : (s0 + s1) / 2);
      group.add(rail);
    }
  }
  for (const [d0, d1] of doors) {
    if (isGlass) {
      const lintel = new THREE.Mesh(new THREE.BoxGeometry(alongX ? d1 - d0 : thick, 0.6, alongX ? thick : d1 - d0), frameMat);
      lintel.position.set(alongX ? (d0 + d1) / 2 : edge, height - 0.3, alongX ? edge : (d0 + d1) / 2);
      group.add(lintel);
    } else if (spec.lintel !== undefined && spec.lintel < height) {
      addBox(box(d0, d1, height), mat, { bottom: spec.lintel, collide: false });
    }
  }
}

/** Rotation that makes a default plane (facing +z) face outwards from a side. */
const FACE_OUT: Record<Side, number> = { minZ: Math.PI, maxZ: 0, minX: -Math.PI / 2, maxX: Math.PI / 2 };
/** Rotation that makes a default plane face into the room from a side. */
const FACE_IN: Record<Side, number> = { minZ: 0, maxZ: Math.PI, minX: Math.PI / 2, maxX: -Math.PI / 2 };

function buildDoorSign({ group }: Ctx, room: RoomDef) {
  const { side, text } = room.sign!;
  const r = room.rect;
  const spec = room.sides[side];
  const style = spec?.style ?? room.walls;
  const glassy = style.type === 'glass';
  const alongX = side === 'minZ' || side === 'maxZ';
  const len = alongX ? r.maxX - r.minX : r.maxZ - r.minZ;
  const w = Math.min(4, len - 0.5);
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(w, w / 6), new THREE.MeshBasicMaterial({ map: plaque(text.toUpperCase(), '#3d4350', 1024, 170, '700 90px system-ui, sans-serif'), transparent: true }));
  const out = side === 'minX' || side === 'minZ' ? -1 : 1;
  const offset = glassy ? 0.02 : spec?.center ? WALL / 2 + 0.02 : WALL + 0.02;
  const edge = side === 'minX' ? r.minX : side === 'maxX' ? r.maxX : side === 'minZ' ? r.minZ : r.maxZ;
  const along = alongX ? (r.minX + r.maxX) / 2 : (r.minZ + r.maxZ) / 2;
  const y = glassy ? (spec?.height ?? room.height) + 0.35 : Math.min((spec?.height ?? room.height) - 0.4, 3.1);
  if (alongX) sign.position.set(along, y, edge + out * offset);
  else sign.position.set(edge + out * offset, y, along);
  sign.rotation.y = FACE_OUT[side];
  group.add(sign);
}

// ------------------------------------------------------------------ main hall

function buildHall({ group, addBox }: Ctx, room: RoomDef, s: StageDef, def: VenueDef) {
  const hall = room.rect;
  const stageMat = toon(s.color ?? '#4b505c');
  addBox({ ...s.rect, top: s.top }, stageMat);
  const cx = (s.rect.minX + s.rect.maxX) / 2;
  const stageEdge = new THREE.Mesh(new THREE.BoxGeometry(s.rect.maxX - s.rect.minX, 0.12, 0.12), new THREE.MeshBasicMaterial({ color: '#e8dcc0' }));
  stageEdge.position.set(cx, s.top, s.rect.maxZ);
  group.add(stageEdge);
  const stepMat = toon('#5c616d');
  for (const x of s.steps) addBox({ minX: x - 2, maxX: x + 2, minZ: s.rect.maxZ, maxZ: s.rect.maxZ + 0.8, top: s.top / 2 }, stepMat);

  // The podium: a lectern with a sloped reading desk and a mic, and the
  // presenter's spot (a glowing ring) right behind it.
  const P = s.podium;
  const spotXY = new THREE.Vector2((P.minX + P.maxX) / 2, P.minZ - 0.75);
  addBox({ ...P, top: s.top + 1.05 }, toon('#2b2d42'), { bottom: s.top });
  const desk = new THREE.Mesh(new THREE.BoxGeometry(P.maxX - P.minX + 0.16, 0.06, 0.62), toon('#c9b28a'));
  desk.position.set(spotXY.x, s.top + 1.12, (P.minZ + P.maxZ) / 2);
  desk.rotation.x = 0.28; // slopes down towards the speaker
  group.add(desk);
  // A little confidence monitor set into the desk, so the speaker sees the slide without turning round.
  const podiumMonitor = new THREE.Mesh(new THREE.PlaneGeometry(0.72, 0.405), new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false }));
  podiumMonitor.position.set(spotXY.x, s.top + 1.155, (P.minZ + P.maxZ) / 2);
  podiumMonitor.rotation.set(-Math.PI / 2 + 0.28, Math.PI, 0, 'YXZ');
  podiumMonitor.name = 'podiumMonitor';
  group.add(podiumMonitor);
  const podiumFront = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.34), new THREE.MeshBasicMaterial({ map: plaque('SPEAKER', '#e8dcc0', 512, 192, '700 92px system-ui, sans-serif'), transparent: true }));
  podiumFront.position.set(spotXY.x, s.top + 0.78, P.maxZ + 0.01);
  group.add(podiumFront);
  // A gooseneck mic off to one side, low enough to stay out of the speaker's eyeline.
  const micStem = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.01, 0.26, 6), toon('#555a63'));
  micStem.position.set(P.maxX - 0.12, s.top + 1.24, P.minZ + 0.2);
  micStem.rotation.x = -0.6;
  const micHead = new THREE.Mesh(new THREE.SphereGeometry(0.03, 10, 8), toon('#2a2a2a'));
  micHead.position.set(P.maxX - 0.12, s.top + 1.35, P.minZ + 0.13);
  group.add(micStem, micHead);
  const spot = new THREE.Mesh(new THREE.RingGeometry(0.5, 0.66, 40), new THREE.MeshBasicMaterial({ color: '#e8dcc0', side: THREE.DoubleSide, transparent: true, opacity: 0.85 }));
  spot.rotation.x = -Math.PI / 2;
  spot.position.set(spotXY.x, s.top + 0.01, spotXY.y);
  spot.name = 'presenterSpot';
  group.add(spot);
  const spotLabel = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 0.6), new THREE.MeshBasicMaterial({ map: plaque('STAND HERE TO PRESENT', '#e8dcc0', 1024, 256, '600 72px system-ui, sans-serif'), transparent: true }));
  spotLabel.rotation.x = -Math.PI / 2;
  spotLabel.position.set(spotXY.x, s.top + 0.02, spotXY.y - 1.05);
  group.add(spotLabel);

  // Velvet rope across the front of the hall, shown when the stage is restricted.
  const rope = new THREE.Group();
  rope.name = 'stageRope';
  rope.visible = false;
  const postMat = toon('#c9a24a');
  const ropeMat = toon('#8e2a35');
  const ropeZ = s.apron.maxZ + 0.1;
  const gap = 2.4;
  for (let x = s.apron.minX + 0.4; x <= s.apron.maxX - 0.3; x += gap) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 1, 8), postMat);
    post.position.set(x, 0.5, ropeZ);
    const knob = new THREE.Mesh(new THREE.SphereGeometry(0.08, 10, 8), postMat);
    knob.position.set(x, 1.02, ropeZ);
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.22, 0.05, 14), postMat);
    base.position.set(x, 0.025, ropeZ);
    rope.add(post, knob, base);
    if (x + gap <= s.apron.maxX - 0.3) {
      const curve = new THREE.QuadraticBezierCurve3(new THREE.Vector3(x, 0.92, ropeZ), new THREE.Vector3(x + gap / 2, 0.62, ropeZ), new THREE.Vector3(x + gap, 0.92, ropeZ));
      rope.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 12, 0.03, 6), ropeMat));
    }
  }
  group.add(rope);

  // Big screen on the back wall. Its size lives in the venue definition
  // (StageDef.screen); the hall's height there must leave room above it.
  const screenW = s.screen.width;
  const screenH = screenW * (9 / 16);
  const bottom = s.screen.bottom ?? 2.2;
  const sx = s.screen.x ?? cx;
  const screenIdle = idleScreenTexture(def.name, s.idleText);
  const frame = new THREE.Mesh(new THREE.BoxGeometry(screenW + screenW * 0.042, screenH + screenW * 0.042, 0.3), toon('#111111'));
  frame.position.set(sx, bottom + screenH / 2, hall.minZ + 0.2);
  group.add(frame);
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(screenW, screenH), new THREE.MeshBasicMaterial({ map: screenIdle, toneMapped: false }));
  screen.position.set(sx, bottom + screenH / 2, hall.minZ + 0.37);
  group.add(screen);

  // Seating.
  if (s.seats) {
    const seatMat = toon(s.seats.color ?? '#7a3e44');
    const backMat = toon(s.seats.back ?? '#5e2f34');
    for (let i = 0; i < s.seats.rows; i++) {
      const z = s.seats.z0 + i * s.seats.dz;
      for (const [minX, maxX] of s.seats.blocks) {
        // Cushion row you can hop onto, with a backrest behind it.
        addBox({ minX, maxX, minZ: z, maxZ: z + 0.6, top: 0.5 }, seatMat);
        addBox({ minX, maxX, minZ: z + 0.6, maxZ: z + 0.8, top: 1.05 }, backMat);
        for (let x = minX + 0.6; x < maxX; x += 1.2) {
          const arm = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.25, 0.6), backMat);
          arm.position.set(x, 0.62, z + 0.3);
          group.add(arm);
        }
      }
    }
  }

  // Ceiling with light strips.
  if (s.ceiling) {
    const ceiling = new THREE.Mesh(new THREE.PlaneGeometry(hall.maxX - hall.minX + 1, hall.maxZ - hall.minZ + 1), toon(s.ceiling, { side: THREE.DoubleSide }));
    ceiling.rotation.x = Math.PI / 2;
    ceiling.position.set((hall.minX + hall.maxX) / 2, room.height, (hall.minZ + hall.maxZ) / 2);
    group.add(ceiling);
    const stripW = (hall.maxX - hall.minX) * 0.67;
    for (let z = hall.minZ + 4; z <= hall.maxZ - 4; z += 6.5) {
      const strip = new THREE.Mesh(new THREE.BoxGeometry(stripW, 0.15, 0.4), new THREE.MeshBasicMaterial({ color: '#f3efe6' }));
      strip.position.set((hall.minX + hall.maxX) / 2, room.height - 0.1, z);
      group.add(strip);
    }
  }

  const stageLight = new THREE.SpotLight('#fff1d6', 120, 30, Math.PI / 6, 0.5, 1.2);
  stageLight.position.set(cx, Math.min(12, room.height - 1), s.rect.maxZ + 7);
  stageLight.target.position.set(spotXY.x * 0.5, 1, spotXY.y);
  group.add(stageLight, stageLight.target);

  if (import.meta.env?.DEV && bottom + screenH + screenW * 0.021 > room.height) console.warn(`${def.id}: the big screen pokes through the ${room.label} ceiling`);

  return {
    screen,
    screenIdle,
    podiumMonitor,
    rope,
  };
}

function idleScreenTexture(name: string, text?: string): THREE.CanvasTexture {
  return canvasTexture(1280, 720, (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, '#20252e');
    g.addColorStop(1, '#3a4250');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#efe6d4';
    ctx.font = '800 130px "Trebuchet MS", system-ui, sans-serif';
    ctx.fillText('MINGLE', w / 2, h * 0.42);
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 58px system-ui, sans-serif';
    ctx.fillText(text ?? 'Where Zoom Meets Doom', w / 2, h * 0.58);
    ctx.font = '500 36px system-ui, sans-serif';
    ctx.fillStyle = 'rgba(255,255,255,0.8)';
    ctx.fillText(name === 'The Atrium' ? 'Step up to the podium to present' : `${name} · step up to the podium to present`, w / 2, h * 0.78);
  });
}

// ------------------------------------------------------------------ breakout

function buildBreakout({ group, boxes }: Ctx, room: RoomDef, frameMat: THREE.Material, rooms: RoomDef[]): Board {
  const b = room.breakout!;
  const r = room.rect;
  const cx = (r.minX + r.maxX) / 2;
  const cz0 = (r.minZ + r.maxZ) / 2;
  // Nudge the table half a metre towards the whiteboard.
  const towards = b.board === 'maxZ' ? [0, 0.5] : b.board === 'minZ' ? [0, -0.5] : b.board === 'maxX' ? [0.5, 0] : [-0.5, 0];
  const tx = cx + towards[0]!;
  const tz = cz0 + towards[1]!;
  if (b.table !== false) {
    const alongX = b.board === 'minZ' || b.board === 'maxZ';
    const [tw, td] = alongX ? [1.8, 1.2] : [1.2, 1.8];
    boxes.push({ minX: tx - tw / 2, maxX: tx + tw / 2, minZ: tz - td / 2, maxZ: tz + td / 2, top: 0.75 });
    const top = new THREE.Mesh(new THREE.BoxGeometry(tw, 0.07, td), toon('#cbb89c'));
    top.position.set(tx, 0.75, tz);
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.72, 0.3), toon('#5b5f69'));
    base.position.set(tx, 0.36, tz);
    group.add(top, base);
  }
  if (b.rug) {
    const rug = new THREE.Mesh(new THREE.PlaneGeometry(r.maxX - r.minX - 1, r.maxZ - r.minZ - 1), toon(b.rug));
    rug.rotation.x = -Math.PI / 2;
    rug.position.set(cx, 0.01, cz0);
    group.add(rug);
  }
  // A whiteboard on one wall, with a slide screen beside it (board on the
  // left, screen on the right as you face the wall).
  const canvas = document.createElement('canvas');
  canvas.width = BOARD_W;
  canvas.height = BOARD_H;
  clearBoard(canvas, room.label);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const alongX = b.board === 'minZ' || b.board === 'maxZ';
  const wallLen = alongX ? r.maxX - r.minX : r.maxZ - r.minZ;
  const panelW = Math.min(2.9, (wallLen - 0.9) / 2);
  const panelH = panelW * (9 / 16);
  const offset = panelW / 2 + 0.1;
  const inward = b.board === 'minX' || b.board === 'minZ' ? 1 : -1;
  const edge0 = b.board === 'minX' ? r.minX : b.board === 'maxX' ? r.maxX : b.board === 'minZ' ? r.minZ : r.maxZ;
  // A wall centred on this edge (shared with the next room) is half inside the room: hang the board on its face.
  const OPP = { minX: 'maxX', maxX: 'minX', minZ: 'maxZ', maxZ: 'minZ' } as const;
  const centred = rooms.some((o) => {
    if (o.id === room.id && o.sides[b.board]?.center) return true;
    const side = o.sides[OPP[b.board]];
    return o.id !== room.id && side?.center && o.rect[OPP[b.board]] === edge0;
  });
  const edge = edge0 + (centred ? inward * WALL / 2 : 0);
  // Facing the wall (direction d = -inward along its axis), your right is (-dz, dx).
  const d = alongX ? [0, -inward] : [-inward, 0];
  const right = [-d[1]!, d[0]!];
  const mid = alongX ? cx : cz0;
  /** Hang a panel `dist` out from the wall, `shift` metres to your right as you face it. */
  const hang = (m: THREE.Object3D, shift: number, dist: number) => {
    const along = mid + shift * (alongX ? right[0]! : right[1]!);
    if (alongX) m.position.set(along, 1.85, edge + inward * dist);
    else m.position.set(edge + inward * dist, 1.85, along);
    m.rotation.y = FACE_IN[b.board];
  };
  const board = new THREE.Mesh(new THREE.PlaneGeometry(panelW, panelH), new THREE.MeshBasicMaterial({ map: texture, toneMapped: false }));
  const boardFrame = new THREE.Mesh(new THREE.BoxGeometry(panelW + 0.15, panelH + 0.15, 0.05), frameMat);
  hang(board, -offset, 0.06);
  hang(boardFrame, -offset, 0.02);
  const screenIdle = podScreenIdle(room.label);
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(panelW, panelH), new THREE.MeshBasicMaterial({ map: screenIdle, toneMapped: false }));
  screen.name = `${room.id}Screen`;
  const bezel = new THREE.Mesh(new THREE.BoxGeometry(panelW + 0.15, panelH + 0.15, 0.08), toon('#15171c'));
  hang(screen, offset, 0.07);
  hang(bezel, offset, 0.02);
  group.add(boardFrame, board, bezel, screen);
  return { canvas, texture, x: board.position.x, z: board.position.z, label: room.label, screen, screenIdle };
}

function podScreenIdle(label: string): THREE.CanvasTexture {
  return canvasTexture(960, 540, (ctx, w, h) => {
    ctx.fillStyle = '#20252e';
    ctx.fillRect(0, 0, w, h);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#efe6d4';
    ctx.font = '700 64px system-ui, sans-serif';
    ctx.fillText(`${label} screen`, w / 2, h * 0.45);
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.font = '500 34px system-ui, sans-serif';
    ctx.fillText('Press L to put slides or a file up here', w / 2, h * 0.62);
  });
}

/** Wipe a whiteboard back to blank, with a faint label in the corner. */
export function clearBoard(canvas: HTMLCanvasElement, label: string) {
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fbfaf7';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = 'rgba(60,64,72,0.35)';
  ctx.font = '600 28px system-ui, sans-serif';
  ctx.fillText(`${label} whiteboard · press B to draw`, 24, canvas.height - 24);
}

// ------------------------------------------------------------------ booths

const BOOTH_SIZE = { S: 3, M: 4, L: 6 } as const;
const FACING_ROT = { maxZ: 0, minZ: Math.PI, maxX: Math.PI / 2, minX: -Math.PI / 2 } as const;

/** The empty shell of an exhibitor booth: back wall, fascia, TV, display table. Dressed by booths.ts. */
function buildBoothShell({ group, boxes }: Ctx, slot: BoothSlot): BuiltBooth {
  const size = BOOTH_SIZE[slot.size];
  const half = size / 2;
  const rotY = FACING_ROT[slot.facing];
  const root = new THREE.Group();
  root.position.set(slot.x, 0, slot.z);
  root.rotation.y = rotY;
  root.name = `booth:${slot.id}`;
  group.add(root);
  // Local frame: open front towards +z, back wall at -z.
  const toWorld = (lx: number, lz: number) => new THREE.Vector2(lx, lz).rotateAround(new THREE.Vector2(0, 0), -rotY).add(new THREE.Vector2(slot.x, slot.z));
  const collide = (lx0: number, lx1: number, lz0: number, lz1: number, top: number) => {
    const a = toWorld(lx0, lz0);
    const b = toWorld(lx1, lz1);
    boxes.push({ minX: Math.min(a.x, b.x), maxX: Math.max(a.x, b.x), minZ: Math.min(a.y, b.y), maxZ: Math.max(a.y, b.y), top });
  };
  const plinths: THREE.Vector3[] = [];
  let tv: BuiltBooth['tv'];
  let fascia: BuiltBooth['fascia'];
  const tvIdle = boothIdleTexture();

  if (slot.style === 'cabinet') {
    // An arcade cabinet: tall box, screen in its face, a control deck sticking out.
    const body = new THREE.Mesh(new THREE.BoxGeometry(1.4, 2.4, 1), toon('#262a3a'));
    body.position.set(0, 1.2, -half + 0.6);
    root.add(body);
    collide(-0.7, 0.7, -half + 0.1, -half + 1.1, BIG);
    tv = new THREE.Mesh(new THREE.PlaneGeometry(1.15, 0.65), new THREE.MeshBasicMaterial({ map: tvIdle, toneMapped: false }));
    tv.position.set(0, 1.75, -half + 1.11);
    root.add(tv);
    const deck = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.12, 0.6), toon('#3b4157'));
    deck.position.set(0, 1.0, -half + 1.35);
    deck.rotation.x = 0.2;
    root.add(deck);
    collide(-0.7, 0.7, -half + 1.1, -half + 1.65, 1.05);
    plinths.push(new THREE.Vector3(0, 1.08, -half + 1.35));
    fascia = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 0.4), new THREE.MeshBasicMaterial({ map: plaque('INSERT EXHIBITOR', '#ffcf5c', 768, 220, '800 84px "Trebuchet MS", system-ui, sans-serif'), transparent: true }));
    fascia.position.set(0, 2.6, -half + 1.11);
    root.add(fascia);
    const marquee = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.45, 0.2), new THREE.MeshBasicMaterial({ color: '#ff4f9a' }));
    marquee.position.set(0, 2.6, -half + 0.95);
    root.add(marquee);
  } else {
    // A trade-show stand: back wall with fascia and TV, a display table with plinths.
    const wallMat = toon('#e8e3da');
    const back = new THREE.Mesh(new THREE.BoxGeometry(size, 2.8, 0.15), wallMat);
    back.position.set(0, 1.4, -half + 0.075);
    root.add(back);
    collide(-half, half, -half, -half + 0.15, BIG);
    for (const sx of [-1, 1]) {
      const side = new THREE.Mesh(new THREE.BoxGeometry(0.1, 1.2, size * 0.45), wallMat);
      side.position.set(sx * (half - 0.05), 0.6, -half + size * 0.225);
      root.add(side);
      collide(sx * half - 0.1 * (sx > 0 ? 1 : 0), sx * half + 0.1 * (sx < 0 ? 1 : 0), -half, -half + size * 0.45, 1.2);
    }
    fascia = new THREE.Mesh(new THREE.PlaneGeometry(size, 0.55), new THREE.MeshBasicMaterial({ map: plaque('YOUR BOOTH HERE', '#5b6170', 1024, 180, '800 100px "Trebuchet MS", system-ui, sans-serif'), transparent: true }));
    fascia.position.set(0, 2.5, -half + 0.16);
    root.add(fascia);
    const tvW = size === 3 ? 1.6 : size === 4 ? 2.2 : 3.2;
    const tvFrame = new THREE.Mesh(new THREE.BoxGeometry(tvW + 0.1, tvW * 0.5625 + 0.1, 0.06), toon('#16181d'));
    tvFrame.position.set(0, 1.35, -half + 0.18);
    root.add(tvFrame);
    tv = new THREE.Mesh(new THREE.PlaneGeometry(tvW, tvW * 0.5625), new THREE.MeshBasicMaterial({ map: tvIdle, toneMapped: false }));
    tv.position.set(0, 1.35, -half + 0.22);
    root.add(tv);
    const tableW = size - 1;
    const tz = -half + size * 0.55;
    const table = new THREE.Mesh(new THREE.BoxGeometry(tableW, 0.9, 0.7), toon('#3d4350'));
    table.position.set(0, 0.45, tz);
    root.add(table);
    const tableTop = new THREE.Mesh(new THREE.BoxGeometry(tableW + 0.06, 0.05, 0.76), toon('#f1ece2'));
    tableTop.position.set(0, 0.92, tz);
    root.add(tableTop);
    collide(-tableW / 2, tableW / 2, tz - 0.35, tz + 0.35, 0.95);
    const n = slot.size === 'S' ? 1 : slot.size === 'M' ? 2 : 3;
    for (let i = 0; i < n; i++) {
      const x = n === 1 ? 0 : -tableW / 2 + (tableW / n) * (i + 0.5);
      const plinth = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.3, 0.08, 24), toon('#c9c2b4'));
      plinth.position.set(x, 0.99, tz);
      root.add(plinth);
      plinths.push(new THREE.Vector3(x, 1.03, tz));
    }
    // Carpet.
    const rug = new THREE.Mesh(new THREE.PlaneGeometry(size, size), toon('#b9b2a4'));
    rug.rotation.x = -Math.PI / 2;
    rug.position.set(0, 0.006, 0);
    root.add(rug);
  }
  const rect = (() => {
    const a = toWorld(-half, -half);
    const b = toWorld(half, half);
    return { minX: Math.min(a.x, b.x), maxX: Math.max(a.x, b.x), minZ: Math.min(a.y, b.y), maxZ: Math.max(a.y, b.y) };
  })();
  return { slot, x: slot.x, z: slot.z, rect, rotY, root, tv: tv!, fascia: fascia!, plinths, front: toWorld(0, half + 1.2) };
}

function boothIdleTexture() {
  return canvasTexture(640, 360, (ctx, w, h) => {
    ctx.fillStyle = '#2a2f3a';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.textAlign = 'center';
    ctx.font = '700 40px system-ui, sans-serif';
    ctx.fillText('Booth available', w / 2, h * 0.48);
    ctx.font = '500 24px system-ui, sans-serif';
    ctx.fillText('Exhibitor slides appear here', w / 2, h * 0.62);
  });
}

// ------------------------------------------------------------------ props

type BrandSigns = {
  logo: Array<{ mat: THREE.MeshBasicMaterial; def: Extract<PropDef, { type: 'logo' }> }>;
  sponsor: Array<{ mat: THREE.MeshToonMaterial; def: Extract<PropDef, { type: 'banner' }> }>;
};

function buildProp({ group, boxes, addBox, tickers }: Ctx, p: PropDef, brand: BrandSigns, kiosks: THREE.Vector2[]) {
  switch (p.type) {
    case 'highTable': {
      const { x, z } = p;
      boxes.push({ minX: x - 0.55, maxX: x + 0.55, minZ: z - 0.55, maxZ: z + 0.55, top: 1.1 });
      const top = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.6, 0.08, 20), toon('#ffffff'));
      top.position.set(x, 1.1, z);
      const legMat = toon('#2b2d42');
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 1.1, 8), legMat);
      leg.position.set(x, 0.55, z);
      const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 0.05, 16), legMat);
      foot.position.set(x, 0.03, z);
      group.add(top, leg, foot);
      if (p.snack !== false) {
        const snack = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.25, 6), toon(['#c48b7a', '#8fae96', '#d6bd8c'][Math.abs(Math.round(x + z + 30)) % 3]!));
        snack.position.set(x + 0.2, 1.27, z);
        group.add(snack);
      }
      return;
    }
    case 'plant': {
      const { x, z } = p;
      const k = p.size ?? 1;
      boxes.push({ minX: x - 0.45 * k, maxX: x + 0.45 * k, minZ: z - 0.45 * k, maxZ: z + 0.45 * k, top: 0.7 * k });
      const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.45 * k, 0.35 * k, 0.7 * k, 12), toon('#b49a80'));
      pot.position.set(x, 0.35 * k, z);
      group.add(pot);
      const leafMat = toon('#6b8f6f');
      for (let i = 0; i < 3; i++) {
        const leaf = new THREE.Mesh(new THREE.IcosahedronGeometry((0.55 - i * 0.12) * k, 0), leafMat);
        leaf.position.set(x, (1.0 + i * 0.45) * k, z);
        group.add(leaf);
      }
      return;
    }
    case 'bar': {
      const top = p.top ?? 1.15;
      addBox({ ...p.rect, top }, toon('#7a6250'));
      const counter = new THREE.Mesh(new THREE.BoxGeometry(p.rect.maxX - p.rect.minX + 0.4, 0.08, p.rect.maxZ - p.rect.minZ + 0.4), toon('#ddd3c3'));
      counter.position.set((p.rect.minX + p.rect.maxX) / 2, top + 0.04, (p.rect.minZ + p.rect.maxZ) / 2);
      group.add(counter);
      if (p.shelf) {
        const s = p.shelf;
        addBox({ ...s, top: 3 }, toon('#5a4a3e'));
        const alongZ = s.maxZ - s.minZ > s.maxX - s.minX;
        const colors = ['#6f9a85', '#a86b6b', '#c9a86a', '#5f7f9a'];
        const from = alongZ ? s.minZ + 1.5 : s.minX + 1.5;
        const to = alongZ ? s.maxZ - 1 : s.maxX - 1;
        for (let t = from; t < to; t += 1.4) {
          const bottle = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, 0.4, 8), toon(colors[Math.floor(t) & 3]!));
          bottle.position.set(alongZ ? s.minX + 0.3 : t, 3.2, alongZ ? t : s.minZ + 0.3);
          group.add(bottle);
        }
      }
      if (p.sign) {
        const sign = new THREE.Mesh(new THREE.PlaneGeometry(p.sign.w ?? 6, (p.sign.w ?? 6) / 4), new THREE.MeshBasicMaterial({ map: plaque(p.sign.text, '#f1ece2'), transparent: true }));
        sign.position.set(p.sign.x, p.sign.y, p.sign.z);
        sign.rotation.y = p.sign.rotY;
        group.add(sign);
      }
      return;
    }
    case 'couch': {
      addBox({ ...p.rect, top: 0.5 }, toon(p.color ?? '#7f9389'));
      const r = p.rect;
      const back: Rect =
        p.back === 'minX' ? { ...r, maxX: r.minX + 0.7 } : p.back === 'maxX' ? { ...r, minX: r.maxX - 0.7 } : p.back === 'minZ' ? { ...r, maxZ: r.minZ + 0.7 } : { ...r, minZ: r.maxZ - 0.7 };
      addBox({ ...back, top: 1.2 }, toon(new THREE.Color(p.color ?? '#7f9389').multiplyScalar(0.85)));
      return;
    }
    case 'mascot': {
      addBox({ minX: p.x - 1.6, maxX: p.x + 1.6, minZ: p.z - 1.6, maxZ: p.z + 1.6, top: 0.8 }, toon('#ffffff'));
      const mascot = new THREE.Group();
      const mBody = new THREE.Mesh(new THREE.CapsuleGeometry(0.9, 1.4, 6, 16), toon('#c9775f'));
      mBody.position.y = 2.4;
      const mHead = new THREE.Mesh(new THREE.BoxGeometry(2.2, 1.7, 1.7), toon('#ece3d3'));
      mHead.position.y = 4.4;
      const mFace = new THREE.Mesh(
        new THREE.PlaneGeometry(1.7, 1.25),
        new THREE.MeshBasicMaterial({
          map: canvasTexture(256, 192, (c, w, h) => {
            c.fillStyle = '#5b7d73';
            c.fillRect(0, 0, w, h);
            c.fillStyle = '#111';
            c.fillRect(w * 0.27, h * 0.3, w * 0.1, h * 0.2);
            c.fillRect(w * 0.63, h * 0.3, w * 0.1, h * 0.2);
            c.lineWidth = 10;
            c.beginPath();
            c.arc(w / 2, h * 0.55, w * 0.2, 0.15 * Math.PI, 0.85 * Math.PI);
            c.stroke();
          }),
        }),
      );
      mFace.position.set(0, 4.4, -0.86);
      mFace.rotation.y = Math.PI;
      const mFace2 = mFace.clone();
      mFace2.position.z = 0.86;
      mFace2.rotation.y = 0;
      mascot.add(mBody, mHead, mFace, mFace2);
      mascot.position.set(p.x, 0, p.z);
      mascot.name = 'mascot';
      group.add(mascot);
      return;
    }
    case 'box':
      addBox({ ...p.rect, top: p.top }, toon(p.color), { bottom: p.bottom, collide: p.collide });
      return;
    case 'plaque': {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(p.w, p.h), new THREE.MeshBasicMaterial({ map: plaque(p.text, p.color, 1024, Math.round((1024 * p.h) / p.w), p.font ?? '700 96px system-ui, sans-serif'), transparent: true }));
      m.position.set(p.x, p.y, p.z);
      m.rotation.y = p.rotY ?? 0;
      group.add(m);
      return;
    }
    case 'banner': {
      const mat = toon('#ffffff', { map: banner(p.lines, p.bg, p.fg) });
      const m = new THREE.Mesh(new THREE.PlaneGeometry(p.w, p.h), mat);
      m.position.set(p.x, p.y, p.z);
      m.rotation.y = p.rotY ?? 0;
      group.add(m);
      if (p.role === 'sponsor') brand.sponsor.push({ mat, def: p });
      return;
    }
    case 'logo': {
      const mat = new THREE.MeshBasicMaterial({ map: plaque(p.text, p.color, 1024, 256, '800 150px "Trebuchet MS", system-ui, sans-serif'), transparent: true });
      const m = new THREE.Mesh(new THREE.PlaneGeometry(p.w, p.h), mat);
      m.position.set(p.x, p.y, p.z);
      m.rotation.y = p.rotY ?? 0;
      group.add(m);
      brand.logo.push({ mat, def: p });
      return;
    }
    case 'light': {
      const l = new THREE.PointLight(p.color, p.intensity, p.distance);
      l.position.set(p.x, p.y, p.z);
      group.add(l);
      return;
    }
    case 'firePit': {
      const { x, z } = p;
      boxes.push({ minX: x - 0.8, maxX: x + 0.8, minZ: z - 0.8, maxZ: z + 0.8, top: 0.45 });
      const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.85, 0.7, 0.45, 20), toon('#4a4038'));
      bowl.position.set(x, 0.225, z);
      group.add(bowl);
      const flames: THREE.Mesh[] = [];
      for (let i = 0; i < 4; i++) {
        const f = new THREE.Mesh(new THREE.ConeGeometry(0.18 + (i % 2) * 0.08, 0.7, 7), new THREE.MeshBasicMaterial({ color: i % 2 ? '#ffb347' : '#ff7a3d', transparent: true, opacity: 0.9 }));
        f.position.set(x + Math.cos(i * 1.7) * 0.25, 0.75, z + Math.sin(i * 1.7) * 0.25);
        group.add(f);
        flames.push(f);
      }
      const glow = new THREE.PointLight('#ffa65c', 6, 7);
      glow.position.set(x, 1.2, z);
      group.add(glow);
      let t = Math.random() * 10;
      tickers.push((dt) => {
        t += dt;
        flames.forEach((f, i) => {
          f.scale.y = 0.8 + 0.3 * Math.sin(t * 7 + i * 2.1);
          f.rotation.y = t * (i % 2 ? 1 : -1);
        });
        glow.intensity = 5 + Math.sin(t * 11) * 0.8;
      });
      return;
    }
    case 'stringLights': {
      const [a, b] = [new THREE.Vector3(...p.from), new THREE.Vector3(...p.to)];
      const mid = a.clone().lerp(b, 0.5);
      mid.y -= a.distanceTo(b) * 0.06;
      const curve = new THREE.QuadraticBezierCurve3(a, mid, b);
      group.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 20, 0.012, 4), toon('#2b2b2b')));
      const bulbMat = new THREE.MeshBasicMaterial({ color: p.color ?? '#ffe7a3' });
      const n = Math.max(4, Math.round(a.distanceTo(b) / 0.8));
      const geo = new THREE.SphereGeometry(0.06, 8, 6);
      for (let i = 1; i < n; i++) {
        const bulb = new THREE.Mesh(geo, bulbMat);
        bulb.position.copy(curve.getPoint(i / n)).add(new THREE.Vector3(0, -0.07, 0));
        group.add(bulb);
      }
      return;
    }
    case 'crate': {
      const s = p.size ?? 1;
      addBox({ minX: p.x - s / 2, maxX: p.x + s / 2, minZ: p.z - s / 2, maxZ: p.z + s / 2, top: s * 0.7 }, toon(p.color ?? '#a57a4a'));
      const slat = new THREE.Mesh(new THREE.BoxGeometry(s + 0.02, 0.08, s + 0.02), toon('#7d5a35'));
      slat.position.set(p.x, s * 0.35, p.z);
      group.add(slat);
      return;
    }
    case 'skyline': {
      // A row of flat buildings with lit windows, far beyond the rooftop's edge.
      const rnd = mulberry(Math.round(p.z * 13 + p.minX));
      for (let x = p.minX; x < p.maxX; ) {
        const w = 6 + rnd() * 10;
        const h = 12 + rnd() * 40;
        const tex = canvasTexture(64, 128, (c, cw, ch) => {
          c.fillStyle = '#2b3047';
          c.fillRect(0, 0, cw, ch);
          for (let yy = 6; yy < ch - 4; yy += 10) {
            for (let xx = 5; xx < cw - 4; xx += 10) {
              c.fillStyle = rnd() > 0.55 ? '#ffd98a' : '#3a4060';
              c.fillRect(xx, yy, 5, 6);
            }
          }
        });
        const b = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex, fog: true }));
        const along = x + w / 2;
        const side = p.side ?? 'minZ';
        if (side === 'minZ' || side === 'maxZ') b.position.set(along, h / 2 - 6, p.z);
        else b.position.set(p.z, h / 2 - 6, along);
        b.rotation.y = side === 'minZ' ? 0 : side === 'maxZ' ? Math.PI : side === 'minX' ? Math.PI / 2 : -Math.PI / 2;
        group.add(b);
        x += w + rnd() * 2;
      }
      return;
    }
    case 'worldMap': {
      const h = p.w * 0.5;
      const tex = canvasTexture(1024, 512, (c, w, hh) => {
        c.fillStyle = '#1d3440';
        c.fillRect(0, 0, w, hh);
        c.strokeStyle = 'rgba(120,220,200,0.25)';
        c.lineWidth = 1;
        for (let x = 0; x < w; x += 64) {
          c.beginPath();
          c.moveTo(x, 0);
          c.lineTo(x, hh);
          c.stroke();
        }
        for (let y = 0; y < hh; y += 64) {
          c.beginPath();
          c.moveTo(0, y);
          c.lineTo(w, y);
          c.stroke();
        }
        // Blobby made-up continents.
        const rnd = mulberry(42);
        c.fillStyle = '#4fae8a';
        for (let i = 0; i < 9; i++) {
          const cx = 80 + rnd() * (w - 160);
          const cy = 80 + rnd() * (hh - 160);
          for (let j = 0; j < 14; j++) {
            c.beginPath();
            c.arc(cx + (rnd() - 0.5) * 140, cy + (rnd() - 0.5) * 90, 18 + rnd() * 34, 0, Math.PI * 2);
            c.fill();
          }
        }
        c.fillStyle = '#ff5b5b';
        for (let i = 0; i < 6; i++) {
          c.beginPath();
          c.arc(60 + rnd() * (w - 120), 60 + rnd() * (hh - 120), 7, 0, Math.PI * 2);
          c.fill();
        }
        c.fillStyle = 'rgba(255,255,255,0.8)';
        c.font = '700 26px ui-monospace, monospace';
        c.fillText('OPERATION: MINGLE', 24, hh - 22);
      });
      const m = new THREE.Mesh(new THREE.PlaneGeometry(p.w, h), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }));
      m.position.set(p.x, p.y, p.z);
      m.rotation.y = p.rotY ?? 0;
      group.add(m);
      return;
    }
    case 'redButton': {
      addBox({ minX: p.x - 0.35, maxX: p.x + 0.35, minZ: p.z - 0.35, maxZ: p.z + 0.35, top: 1.0 }, toon('#3a3f48'));
      const btn = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.22, 0.12, 20), new THREE.MeshBasicMaterial({ color: '#e23b3b' }));
      btn.position.set(p.x, 1.06, p.z);
      btn.name = 'redButton';
      group.add(btn);
      const label = new THREE.Mesh(new THREE.PlaneGeometry(0.66, 0.16), new THREE.MeshBasicMaterial({ map: plaque('DO NOT PRESS', '#e8dcc0', 512, 124, '800 70px system-ui, sans-serif'), transparent: true }));
      label.position.set(p.x, 0.8, p.z + 0.36);
      group.add(label);
      return;
    }
    case 'arcadeCabinet': {
      // Decorative cabinet (not a booth): a glowing attract screen.
      const cab = new THREE.Group();
      cab.position.set(p.x, 0, p.z);
      cab.rotation.y = p.rotY ?? 0;
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.9, 2.1, 0.8), toon(p.color));
      body.position.y = 1.05;
      const scr = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 0.5), new THREE.MeshBasicMaterial({ color: '#7cf3ff' }));
      scr.position.set(0, 1.55, 0.41);
      cab.add(body, scr);
      group.add(cab);
      const r = 0.55;
      boxes.push({ minX: p.x - r, maxX: p.x + r, minZ: p.z - r, maxZ: p.z + r, top: BIG });
      let t = Math.random() * 10;
      const mat = scr.material;
      tickers.push((dt) => {
        t += dt;
        mat.color.setHSL((t * 0.08) % 1, 0.8, 0.6);
      });
      return;
    }
    case 'neon': {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(p.w, p.h), new THREE.MeshBasicMaterial({ map: neonSign(p.text, p.color), transparent: true, toneMapped: false }));
      m.position.set(p.x, p.y, p.z);
      m.rotation.y = p.rotY ?? 0;
      group.add(m);
      return;
    }
    case 'highScore': {
      const h = p.w * 0.6;
      const tex = canvasTexture(640, 384, (c, w, hh) => {
        c.fillStyle = '#0b0d1a';
        c.fillRect(0, 0, w, hh);
        c.fillStyle = '#ffcf5c';
        c.font = '800 44px ui-monospace, monospace';
        c.textAlign = 'center';
        c.fillText('HIGH SCORES', w / 2, 60);
        c.font = '700 32px ui-monospace, monospace';
        const rows = [
          ['1UP', 'CARDS SWAPPED', '999'],
          ['2UP', 'HIGH FIVES', '512'],
          ['3UP', 'BEST QUESTION', '256'],
          ['4UP', 'FRIENDS MADE', '128'],
        ];
        rows.forEach(([a, b, s], i) => {
          c.fillStyle = ['#ff4f9a', '#7cf3ff', '#9dff7c', '#ffffff'][i]!;
          c.textAlign = 'left';
          c.fillText(`${a}  ${b}`, 40, 130 + i * 60);
          c.textAlign = 'right';
          c.fillText(s!, w - 40, 130 + i * 60);
        });
      });
      const m = new THREE.Mesh(new THREE.PlaneGeometry(p.w, h), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }));
      m.position.set(p.x, p.y, p.z);
      m.rotation.y = p.rotY ?? 0;
      group.add(m);
      return;
    }
    case 'kiosk': {
      // The "Wingmate" matchmaking kiosk: a friendly robot on a stand.
      const k = new THREE.Group();
      k.position.set(p.x, 0, p.z);
      k.rotation.y = p.rotY ?? 0;
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 1.1, 10), toon('#3d4350'));
      post.position.y = 0.55;
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.6, 0.4), toon('#f1ece2'));
      head.position.y = 1.4;
      const face = new THREE.Mesh(
        new THREE.PlaneGeometry(0.66, 0.46),
        new THREE.MeshBasicMaterial({
          map: canvasTexture(256, 180, (c, w, h) => {
            c.fillStyle = '#ff6fa3';
            c.fillRect(0, 0, w, h);
            c.fillStyle = '#ffffff';
            c.font = '800 40px system-ui, sans-serif';
            c.textAlign = 'center';
            c.fillText('WINGMATE', w / 2, h * 0.38);
            c.font = '600 24px system-ui, sans-serif';
            c.fillText('who should I meet?', w / 2, h * 0.62);
            c.fillText('press J', w / 2, h * 0.84);
          }),
          toneMapped: false,
        }),
      );
      face.position.set(0, 1.4, 0.21);
      const heart = new THREE.Mesh(new THREE.SphereGeometry(0.09, 12, 10), new THREE.MeshBasicMaterial({ color: '#ff3d7f' }));
      heart.position.set(0, 1.85, 0);
      k.add(post, head, face, heart);
      group.add(k);
      boxes.push({ minX: p.x - 0.4, maxX: p.x + 0.4, minZ: p.z - 0.4, maxZ: p.z + 0.4, top: BIG });
      kiosks.push(new THREE.Vector2(p.x, p.z));
      let t = Math.random() * 10;
      tickers.push((dt) => {
        t += dt;
        heart.position.y = 1.85 + Math.sin(t * 3) * 0.05;
        heart.scale.setScalar(1 + Math.max(0, Math.sin(t * 6)) * 0.2);
      });
      return;
    }
  }
}

/** Wooden floorboards (rooftop decking, bunker canteen). */
function boards(a: string, b: string): THREE.CanvasTexture {
  const tex = canvasTexture(256, 256, (c, w, h) => {
    c.fillStyle = a;
    c.fillRect(0, 0, w, h);
    const rnd = mulberry(7);
    for (let y = 0; y < h; y += 32) {
      c.fillStyle = rnd() > 0.5 ? b : a;
      c.fillRect(0, y + 2, w, 28);
      c.fillStyle = 'rgba(0,0,0,0.18)';
      c.fillRect(0, y, w, 2);
      const cut = Math.floor(rnd() * w);
      c.fillRect(cut, y, 2, 32);
    }
  });
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

/** Small seeded random numbers, so procedural props look the same for everyone. */
function mulberry(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Floor height under a point, letting people step up onto low things. */
export function groundAt(boxes: Box[], x: number, z: number, feetY: number, radius: number, stepUp: number): number {
  let ground = 0;
  for (const b of boxes) {
    if (b.top > feetY + stepUp) continue;
    if (x + radius * 0.5 < b.minX || x - radius * 0.5 > b.maxX || z + radius * 0.5 < b.minZ || z - radius * 0.5 > b.maxZ) continue;
    if (b.top > ground) ground = b.top;
  }
  return ground;
}

/** True if a circle at (x, z) overlaps a box too tall to step onto. */
export function blocked(boxes: Box[], x: number, z: number, feetY: number, radius: number, stepUp: number): boolean {
  for (const b of boxes) {
    if (b.top <= feetY + stepUp) continue;
    const cx = Math.max(b.minX, Math.min(x, b.maxX));
    const cz = Math.max(b.minZ, Math.min(z, b.maxZ));
    const dx = x - cx;
    const dz = z - cz;
    if (dx * dx + dz * dz < radius * radius) return true;
  }
  return false;
}
