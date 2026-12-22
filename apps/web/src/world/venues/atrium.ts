import type { VenueDef } from './types';

/**
 * The Atrium: the original Mingle venue. A networking lobby with a juice bar,
 * high tables and two soundproof glass pods, joined by a wide doorway to an
 * auditorium with a stage and a giant screen.
 */
export const ATRIUM: VenueDef = {
  id: 'atrium',
  name: 'The Atrium',
  tagline: 'Hotel lobby and auditorium',
  suits: 'Meetups, talks and socials of any size up to 200',
  tier: 'free',
  delegates: { min: 10, max: 200 },
  sky: { top: '#1d2230', mid: '#3d4659', bottom: '#8f97a6', fog: '#3a4150' },
  light: { sky: '#fff9f0', ground: '#7a7468', intensity: 1.7, sun: '#ffffff', sunIntensity: 1.4 },
  defaultZone: 'lobby',
  rooms: [
    {
      id: 'lobby',
      label: 'Networking lobby',
      kind: 'networking',
      rect: { minX: -20, maxX: 20, minZ: 0, maxZ: 30 },
      height: 7,
      floor: { type: 'checker', a: '#e4dccd', b: '#ebe5d9' },
      walls: { type: 'panel', base: '#e9e5dd', stripe: '#c4ae8c' },
      sides: { minX: {}, maxX: {}, maxZ: {}, minZ: { center: true, doors: [[-4, 4]], height: 23, lintel: 5 } },
    },
    {
      id: 'auditorium',
      label: 'Auditorium',
      kind: 'hall',
      rect: { minX: -18, maxX: 18, minZ: -34, maxZ: 0 },
      // Tall enough for the full-width screen and its frame, with a little air above.
      height: 23,
      floor: { type: 'carpet', a: '#363a45', b: '#4a5060' },
      walls: { type: 'panel', base: '#2e333d', stripe: '#7c6a52' },
      sides: { minX: {}, maxX: {}, minZ: {} },
      stage: {
        rect: { minX: -13, maxX: 13, minZ: -34, maxZ: -25 },
        top: 1.1,
        steps: [-9, 0, 9],
        podium: { minX: 5, maxX: 6.2, minZ: -28.2, maxZ: -27.4 },
        // As wide as the hall bar a metre each side, so slides read from the back row.
        screen: { width: 34, bottom: 1.4 },
        apron: { minX: -18, maxX: 18, minZ: -34, maxZ: -22.6 },
        seats: { z0: -20, rows: 7, dz: 2.3, blocks: [[-14.5, -2.5], [2.5, 14.5]] },
        ceiling: '#23272f',
      },
    },
    {
      id: 'podA',
      label: 'Pod A',
      kind: 'breakout',
      rect: { minX: -19.75, maxX: -12.5, minZ: 23.5, maxZ: 29.75 },
      height: 3,
      floor: { type: 'none' },
      walls: { type: 'glass' },
      sides: { minZ: { doors: [[-14.9, -13.1]] }, maxX: {} },
      breakout: { capacity: 6, board: 'maxZ', rug: '#c9c2b4' },
      sign: { side: 'minZ', text: 'Pod A · private' },
    },
    {
      id: 'podB',
      label: 'Pod B',
      kind: 'breakout',
      rect: { minX: 12.5, maxX: 19.75, minZ: 25, maxZ: 29.75 },
      height: 3,
      floor: { type: 'none' },
      walls: { type: 'glass' },
      sides: { minZ: { doors: [[13.1, 14.9]] }, minX: {} },
      breakout: { capacity: 6, board: 'maxZ', rug: '#c9c2b4' },
      sign: { side: 'minZ', text: 'Pod B · private' },
    },
  ],
  props: [
    ...([
      [-12, 8], [-6, 6], [0, 9], [6, 6], [10, 12], [-10, 15], [-4, 14], [4, 16], [-12, 22], [-5, 21], [8, 21],
    ] as Array<[number, number]>).map(([x, z]) => ({ type: 'highTable' as const, x, z })),
    { type: 'bar', rect: { minX: 14.5, maxX: 16, minZ: 7, maxZ: 23 }, shelf: { minX: 19, maxX: 20, minZ: 6, maxZ: 24 }, sign: { text: 'JUICE BAR', x: 19.45, y: 4.6, z: 15, rotY: -Math.PI / 2 } },
    { type: 'couch', rect: { minX: -19.9, maxX: -17.3, minZ: 7, maxZ: 11 }, back: 'minX' },
    { type: 'couch', rect: { minX: -19.9, maxX: -17.3, minZ: 15, maxZ: 19 }, back: 'minX' },
    { type: 'plant', x: -18.5, z: 2 },
    { type: 'plant', x: 18.5, z: 2 },
    { type: 'plant', x: -6, z: 1.2 },
    { type: 'plant', x: 6, z: 1.2 },
    { type: 'mascot', x: 0, z: 25 },
    { type: 'logo', text: 'MINGLE', color: '#6b5b4b', x: 0, y: 4.6, z: 29.99, rotY: Math.PI, w: 7.2, h: 1.8 },
    { type: 'banner', role: 'sponsor', lines: ['WHERE ZOOM', 'MEETS DOOM'], bg: '#3f4a5a', fg: '#efe6d4', x: -19.99, y: 4.2, z: 15, rotY: Math.PI / 2, w: 7, h: 1.75 },
    { type: 'plaque', text: 'AUDITORIUM  →  KEYNOTES', color: '#5a4a3e', x: 0, y: 6.2, z: 0.27, w: 8, h: 2 },
    { type: 'light', kind: 'point', color: '#ffe2b8', intensity: 12, distance: 12, x: 17, y: 3, z: 15 },
  ],
  groupTables: [[-6, 6], [6, 6], [-10, 15], [10, 12], [-4, 14], [4, 16], [-5, 21], [8, 21]],
  // Clear of the mascot, so the first thing you see is the room and the people in it.
  spawn: { rect: { minX: 4.5, maxX: 9, minZ: 26, maxZ: 29.2 }, yaw: 0.2 },
  waypoints: [
    [13.6, 10], [13.6, 18], // bar
    [-14, 22.5], [-16.5, 26], [14, 24], [16, 27.5], // pods
    [0, 2], [0, -3], // doorway
    [-8, -10], [8, -12], [0, -16], [-16, -14], [16, -8],
  ],
};
