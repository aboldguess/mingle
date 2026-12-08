import type { BoothSlot, PropDef, VenueDef } from './types';

/**
 * The Arcade: a neon retro arcade crossed with a LAN party. The High Score
 * Hall (stage, tiered gaming chairs), a floor of eight arcade-cabinet booths
 * whose screens are the booth TVs and whose control decks hold the models,
 * three LAN rooms for private chats, and the prize-counter lounge with
 * tables, two Wingmate kiosks and a Versus row of cabinets.
 *
 *   z -16 +--------------------+-------------------------+
 *         | [== SCREEN ==]  S  |  B    B    B    B       |  Cabinet floor
 *         |  chairs   chairs   |                         |
 *         |  chairs   chairs  door  B    B    B    B     |
 *   z -2  +--LAN--+--LAN--+LAN-+-door---+--- door ---+---+
 *         |  P    |  P    |  P |  T    T   T      K  V  |  Lounge
 *         +-------+-------+----+    T    T   T       V  |
 *         | K   [ PRIZE COUNTER ]      T    T      o  V  |
 *   z 14  +---------------------------------------------+
 *        x -20                x 0                     x 20
 */

const cabinetRow = (z: number, facing: BoothSlot['facing'], from: number): BoothSlot[] =>
  [3.5, 7.5, 11.5, 15.5].map((x, i) => ({ id: `c${from + i}`, size: 'S', x, z, facing, style: 'cabinet' }));

const tables: Array<[number, number]> = [[-15, 8], [-9.5, 7], [-4, 8.5], [1.5, 4], [6.5, 5.5], [11.5, 4], [3, 10], [9, 10.5]];

const neonColors = ['#ff4f9a', '#7cf3ff', '#9dff7c', '#ffcf5c'];

export const ARCADE: VenueDef = {
  id: 'arcade',
  name: 'The Arcade',
  tagline: 'Neon arcade and LAN party',
  suits: 'Game jams, hackathon showcases, developer meetups and student societies (30 to 120 people)',
  tier: 'standard',
  delegates: { min: 30, max: 120 },
  sky: { top: '#07060f', mid: '#0d0b1c', bottom: '#151229', fog: '#0d0b1c', fogNear: 35, fogFar: 90 },
  light: { sky: '#e9e4ff', ground: '#3b3350', intensity: 1.5, sun: '#f3eaff', sunIntensity: 0.8 },
  defaultZone: 'lounge',
  rooms: [
    {
      id: 'hall',
      label: 'High Score Hall',
      kind: 'hall',
      rect: { minX: -20, maxX: 0, minZ: -16, maxZ: -2 },
      height: 7,
      floor: { type: 'carpet', a: '#241d3d', b: '#2e2650', tile: 2 },
      walls: { type: 'panel', base: '#1d1a30', stripe: '#ff4f9a' },
      sides: {
        minX: {},
        minZ: {},
        maxX: { center: true, doors: [[-7.5, -4]], lintel: 3 },
        maxZ: { center: true, doors: [[-2.8, -0.2]], lintel: 3 },
      },
      stage: {
        rect: { minX: -16, maxX: -4, minZ: -16, maxZ: -12.5 },
        top: 0.6,
        steps: [-10],
        podium: { minX: -7.4, maxX: -6.4, minZ: -13.8, maxZ: -13.2 },
        screen: { width: 8, x: -10, bottom: 1.6 },
        apron: { minX: -20, maxX: 0, minZ: -16, maxZ: -10.6 },
        seats: { z0: -8.6, rows: 4, dz: 1.6, blocks: [[-18.5, -11], [-9, -1.5]], color: '#e0306f', back: '#2a2440' },
        color: '#2a2440',
        ceiling: '#120f22',
        idleText: 'PRESS START',
      },
    },
    {
      id: 'cabinets',
      label: 'Cabinet floor',
      kind: 'expo',
      rect: { minX: 0, maxX: 20, minZ: -16, maxZ: -2 },
      height: 5,
      floor: { type: 'checker', a: '#1c1a2e', b: '#26233d', tile: 2 },
      walls: { type: 'panel', base: '#1d1a30', stripe: '#7cf3ff' },
      sides: { maxX: {}, minZ: {}, maxZ: { center: true, doors: [[5, 15]], lintel: 3 } },
    },
    {
      id: 'lounge',
      label: 'Prize-counter lounge',
      kind: 'networking',
      rect: { minX: -20, maxX: 20, minZ: -2, maxZ: 14 },
      height: 5,
      floor: { type: 'carpet', a: '#2b2347', b: '#352b57', tile: 2 },
      walls: { type: 'panel', base: '#221d38', stripe: '#9dff7c' },
      sides: { minX: {}, maxX: {}, maxZ: {} },
    },
    ...[
      { id: 'lan1', label: 'LAN room 1', minX: -20, maxX: -14.4, rug: '#ff4f9a' },
      { id: 'lan2', label: 'LAN room 2', minX: -14.4, maxX: -8.8, rug: '#7cf3ff' },
      { id: 'lan3', label: 'LAN room 3', minX: -8.8, maxX: -3.2, rug: '#9dff7c' },
    ].map((r) => ({
      id: r.id,
      label: r.label,
      kind: 'breakout' as const,
      rect: { minX: r.minX, maxX: r.maxX, minZ: -2, maxZ: 4 },
      height: 3.2,
      floor: { type: 'none' as const },
      walls: { type: 'panel' as const, base: '#2a2541', stripe: r.rug },
      sides: { maxX: { center: true }, maxZ: { center: true, doors: [[r.minX + 2, r.minX + 3.6]] as Array<[number, number]>, lintel: 2.4 } },
      breakout: { capacity: 6, board: 'minZ' as const, rug: '#2f2a48', table: true },
      sign: { side: 'maxZ' as const, text: `${r.label} · private` },
    })),
  ],
  props: [
    ...tables.map(([x, z]) => ({ type: 'highTable' as const, x, z })),
    // The prize counter, with shelves of prizes behind.
    { type: 'bar', rect: { minX: -12, maxX: -3, minZ: 11.4, maxZ: 12.5 }, top: 1.1, shelf: { minX: -12.5, maxX: -2.5, minZ: 13.3, maxZ: 14 }, sign: { text: 'PRIZES', x: -7.5, y: 3.6, z: 13.98, rotY: Math.PI, w: 4 } },
    // The Versus row: cabinets in pairs along the east wall.
    ...([1.5, 3.5, 6.5, 8.5] as number[]).map((z, i) => ({ type: 'arcadeCabinet' as const, x: 19.3, z, rotY: -Math.PI / 2, color: ['#3a2f6b', '#6b2f4f'][i % 2]! })),
    { type: 'neon', text: 'VERSUS', color: '#ff4f9a', x: 19.95, y: 3.4, z: 5, rotY: -Math.PI / 2, w: 4, h: 1.1 },
    { type: 'kiosk', x: 15.5, z: 9, rotY: -0.6 },
    { type: 'kiosk', x: -17.5, z: 7.5, rotY: Math.PI / 2 },
    // Signs.
    { type: 'neon', text: 'HIGH SCORE HALL', color: '#7cf3ff', x: -1.5, y: 3.6, z: -1.72, w: 5, h: 1 },
    { type: 'neon', text: 'INSERT COIN', color: '#ffcf5c', x: 10, y: 3.6, z: -15.9, w: 7, h: 1.4 },
    { type: 'neon', text: 'CABINETS', color: '#9dff7c', x: 10, y: 3.9, z: -1.72, rotY: Math.PI, w: 4.5, h: 1 },
    { type: 'highScore', x: -19.88, y: 3, z: -6.5, rotY: Math.PI / 2, w: 4 },
    { type: 'highScore', x: 4, y: 2.8, z: 13.98, rotY: Math.PI, w: 3.6 },
    { type: 'logo', text: 'MINGLE', color: '#ff4f9a', x: 10, y: 3.6, z: 13.99, rotY: Math.PI, w: 5, h: 1.25 },
    { type: 'banner', role: 'sponsor', lines: ['WHERE ZOOM', 'MEETS DOOM'], bg: '#2a2440', fg: '#ffcf5c', x: -19.99, y: 2.6, z: 11, rotY: Math.PI / 2, w: 4, h: 1 },
    { type: 'plant', x: 18.8, z: 13, size: 0.8 },
    { type: 'plant', x: -1.6, z: 13, size: 0.8 },
    // Coloured light pools.
    ...([[-10, -8], [10, -9], [-6, 7], [8, 7]] as Array<[number, number]>).map(([x, z], i): PropDef => ({ type: 'light', kind: 'point', color: neonColors[i]!, intensity: 7, distance: 14, x, y: 3.6, z })),
  ],
  groupTables: tables,
  booths: [...cabinetRow(-14.4, 'maxZ', 1), ...cabinetRow(-5.6, 'minZ', 5)],
  spawn: { rect: { minX: 9, maxX: 15, minZ: 12.2, maxZ: 13 }, yaw: 0 },
  waypoints: [[10, -10], [5, -9.5], [15, -9.5], [-10, -6], [-6, -4], [-17, 1], [-11.5, 1], [-6, 1], [16, 2.5], [-7.5, 10], [0, 12]],
};
