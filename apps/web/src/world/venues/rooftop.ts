import type { PropDef, VenueDef } from './types';

/**
 * The Rooftop: a rooftop bar at golden hour. A soapbox stage for lightning
 * talks, a bar with high tables, a fire-pit lounge, two cabanas for private
 * chats and a row of four pop-up stalls for exhibitors.
 *
 *   z -16 +----------+----------------+----------+
 *         | fire pits|  [==] soapbox  | pop-up B |
 *         |  ( ) ( ) |   standing     | pop-up B |
 *   z -4  +----------+----------------+----------+
 *         |  T   T      BAR       T     | cabana |
 *         |  T     K         T          | cabana |
 *   z 14  +-------------- lift o ------------------+
 *        x -16      x -8            x 8         x 16
 */
const posts: PropDef[] = ([
  [-16, -16], [-8, -16], [8, -16], [16, -16], [-16, 14], [16, 14], [-16, -4], [16, -4],
] as Array<[number, number]>).map(([x, z]) => ({ type: 'box', rect: { minX: x - 0.08, maxX: x + 0.08, minZ: z - 0.08, maxZ: z + 0.08 }, top: 4.2, color: '#2f2a26' }));

const lights: PropDef[] = ([
  [[-16, 4.1, -16], [16, 4.1, 14]],
  [[16, 4.1, -16], [-16, 4.1, 14]],
  [[-16, 4.1, -4], [16, 4.1, -4]],
  [[-8, 4.1, -16], [-16, 4.1, 14]],
  [[8, 4.1, -16], [16, 4.1, 14]],
] as Array<[[number, number, number], [number, number, number]]>).map(([from, to]) => ({ type: 'stringLights', from, to }));

export const ROOFTOP: VenueDef = {
  id: 'rooftop',
  name: 'The Rooftop',
  tagline: 'Sunset rooftop bar',
  suits: 'Meetups, socials, after-parties and alumni drinks (20 to 80 people)',
  tier: 'standard',
  delegates: { min: 20, max: 80 },
  sky: { top: '#36457a', mid: '#f08a5d', bottom: '#ffd29a', fog: '#e9906a', fogNear: 70, fogFar: 230 },
  light: { sky: '#ffe9d0', ground: '#6a5a50', intensity: 1.6, sun: '#ffd3a0', sunIntensity: 1.6 },
  defaultZone: 'bar',
  rooms: [
    {
      id: 'soapbox',
      label: 'Soapbox stage',
      kind: 'hall',
      rect: { minX: -8, maxX: 8, minZ: -16, maxZ: -4 },
      height: 6,
      floor: { type: 'boards', a: '#9c7a58', b: '#8a6a4c', tile: 3 },
      walls: { type: 'rail', color: '#2f2a26' },
      sides: { minZ: {} },
      stage: {
        rect: { minX: -4, maxX: 4, minZ: -16, maxZ: -12.5 },
        top: 0.6,
        steps: [0],
        podium: { minX: 2, maxX: 2.9, minZ: -14, maxZ: -13.4 },
        screen: { width: 6, x: 0, bottom: 1.5 },
        apron: { minX: -8, maxX: 8, minZ: -16, maxZ: -10.8 },
        color: '#7a5a3c',
        idleText: 'Lightning talks at sunset',
      },
    },
    {
      id: 'firepits',
      label: 'Fire-pit lounge',
      kind: 'networking',
      rect: { minX: -16, maxX: -8, minZ: -16, maxZ: -4 },
      height: 6,
      floor: { type: 'boards', a: '#9c7a58', b: '#8a6a4c', tile: 3 },
      walls: { type: 'rail', color: '#2f2a26' },
      sides: { minX: {}, minZ: {} },
    },
    {
      id: 'popups',
      label: 'Pop-up stalls',
      kind: 'expo',
      rect: { minX: 8, maxX: 16, minZ: -16, maxZ: -4 },
      height: 6,
      floor: { type: 'boards', a: '#9c7a58', b: '#8a6a4c', tile: 3 },
      walls: { type: 'rail', color: '#2f2a26' },
      sides: { maxX: {}, minZ: {} },
    },
    {
      id: 'bar',
      label: 'Rooftop bar',
      kind: 'networking',
      rect: { minX: -16, maxX: 16, minZ: -4, maxZ: 14 },
      height: 6,
      floor: { type: 'boards', a: '#a7835f', b: '#94724f', tile: 3 },
      walls: { type: 'rail', color: '#2f2a26' },
      sides: { minX: {}, maxX: {}, maxZ: {} },
    },
    {
      id: 'cabanaA',
      label: 'Cabana A',
      kind: 'breakout',
      rect: { minX: 12, maxX: 16, minZ: 5, maxZ: 9.5 },
      height: 2.8,
      floor: { type: 'none' },
      walls: { type: 'plain', color: '#efe1c4' },
      sides: { minX: { center: true, doors: [[6.4, 8]], lintel: 2.2 }, minZ: { center: true }, maxZ: { center: true }, maxX: { center: true } },
      breakout: { capacity: 6, board: 'maxX', rug: '#c96f4a', table: true },
      sign: { side: 'minX', text: 'Cabana A' },
    },
    {
      id: 'cabanaB',
      label: 'Cabana B',
      kind: 'breakout',
      rect: { minX: 12, maxX: 16, minZ: 9.5, maxZ: 14 },
      height: 2.8,
      floor: { type: 'none' },
      walls: { type: 'plain', color: '#efe1c4' },
      sides: { minX: { center: true, doors: [[10.9, 12.5]], lintel: 2.2 }, maxZ: { center: true }, maxX: { center: true } },
      breakout: { capacity: 6, board: 'maxX', rug: '#4a8a8a', table: true },
      sign: { side: 'minX', text: 'Cabana B' },
    },
  ],
  props: [
    ...([[-12, 0], [-8, 3], [-12, 8], [-6, 10], [5, 0], [8, 4], [-2, 1], [3, 9]] as Array<[number, number]>).map(([x, z]) => ({ type: 'highTable' as const, x, z })),
    // The bar island, with a neon sign on two posts.
    { type: 'bar', rect: { minX: -4, maxX: 4, minZ: 5.2, maxZ: 6.4 }, top: 1.1 },
    { type: 'box', rect: { minX: -4.1, maxX: -3.9, minZ: 5.7, maxZ: 5.9 }, top: 3.4, color: '#2f2a26' },
    { type: 'box', rect: { minX: 3.9, maxX: 4.1, minZ: 5.7, maxZ: 5.9 }, top: 3.4, color: '#2f2a26' },
    { type: 'neon', text: 'GOLDEN HOUR', color: '#ffb347', x: 0, y: 3.3, z: 5.92, w: 6, h: 1.5 },
    { type: 'neon', text: 'GOLDEN HOUR', color: '#ffb347', x: 0, y: 3.3, z: 5.68, rotY: Math.PI, w: 6, h: 1.5 },
    // Fire pits with crate seats.
    { type: 'firePit', x: -12.5, z: -12.5 },
    { type: 'firePit', x: -12, z: -7.5 },
    ...([[-14.3, -12.5], [-10.7, -12.5], [-12.5, -14.4], [-13.8, -7.5], [-10.2, -7.5], [-12, -9.4]] as Array<[number, number]>).map(([x, z]) => ({ type: 'crate' as const, x, z, size: 0.7 })),
    // The soapbox stage's backdrop, for the screen to hang on.
    { type: 'box', rect: { minX: -4.8, maxX: 4.8, minZ: -16.35, maxZ: -16.15 }, top: 5.3, color: '#3b3330' },
    // The lift you arrive in.
    { type: 'box', rect: { minX: -2.5, maxX: 2.5, minZ: 14.05, maxZ: 15 }, top: 3.4, color: '#7c8088' },
    { type: 'logo', text: 'MINGLE', color: '#ffd29a', x: 0, y: 4.2, z: 14.02, rotY: Math.PI, w: 6, h: 1.5 },
    { type: 'plaque', text: '▼ LIFT ▼', color: '#2a2d33', x: 0, y: 2.4, z: 14.03, rotY: Math.PI, w: 2.4, h: 0.6 },
    // Sponsor banner on a stand by the rail.
    { type: 'box', rect: { minX: -15.9, maxX: -15.7, minZ: 1.5, maxZ: 6.5 }, top: 3.4, color: '#2f2a26' },
    { type: 'banner', role: 'sponsor', lines: ['WHERE ZOOM', 'MEETS DOOM'], bg: '#3f4a5a', fg: '#efe6d4', x: -15.65, y: 2.3, z: 4, rotY: Math.PI / 2, w: 4.4, h: 1.1 },
    { type: 'kiosk', x: 6.5, z: 11.5, rotY: -0.5 },
    { type: 'plant', x: -15, z: 13, size: 0.9 },
    { type: 'plant', x: 10.8, z: 13, size: 0.9 },
    { type: 'plant', x: -7.2, z: -4.6, size: 0.7 },
    { type: 'plant', x: 7.2, z: -4.6, size: 0.7 },
    ...posts,
    ...lights,
    // The city all around, and the street far below.
    { type: 'skyline', side: 'minZ', z: -80, minX: -120, maxX: 120 },
    { type: 'skyline', side: 'maxZ', z: 80, minX: -120, maxX: 120 },
    { type: 'skyline', side: 'minX', z: -80, minX: -80, maxX: 80 },
    { type: 'skyline', side: 'maxX', z: 80, minX: -80, maxX: 80 },
    { type: 'box', rect: { minX: -200, maxX: 200, minZ: -200, maxZ: 200 }, top: -6, bottom: -6.2, color: '#3a3346', collide: false },
    { type: 'light', kind: 'point', color: '#ffc68a', intensity: 10, distance: 16, x: 0, y: 3, z: 3 },
  ],
  groupTables: [[-12, 0], [-8, 3], [-12, 8], [-6, 10], [5, 0], [8, 4], [-2, 1], [3, 9]],
  spawn: { rect: { minX: -2.5, maxX: 2.5, minZ: 12.6, maxZ: 13.4 }, yaw: 0 },
  waypoints: [[-12, -10], [-9, -5.5], [0, -8], [-3, -9], [11, -10], [10, -6], [10, 7], [10, 11.5], [0, 8], [-10, 12]],
  booths: [
    { id: 'p1', size: 'S', x: 14.4, z: -14.5, facing: 'minX' },
    { id: 'p2', size: 'S', x: 14.4, z: -11.45, facing: 'minX' },
    { id: 'p3', size: 'S', x: 14.4, z: -8.4, facing: 'minX' },
    { id: 'p4', size: 'S', x: 14.4, z: -5.35, facing: 'minX' },
  ],
};
