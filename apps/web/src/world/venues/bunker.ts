import type { VenueDef } from './types';

/**
 * The Bunker: a secret-base HQ for small teams who want to plot something.
 * A briefing room with a big screen, the Mess (one long canteen table, a
 * Wingmate kiosk and a big red button) and two private rooms: the Map Room
 * and the Radio Room.
 *
 *   z -12 +----------------------+
 *         |  [=== SCREEN ===]  S |  Briefing room (hall)
 *         |   seats x 3 rows     |
 *   z 0   +-------  door  -------+----------+
 *         |  Mess: long table    | Radio  P |
 *         |  T   T   T     K     +----------+
 *         |       o spawn        | Map    P |
 *   z 12  +----------------------+----------+
 *        x -8                   x 8.5      x 14
 */
export const BUNKER: VenueDef = {
  id: 'bunker',
  name: 'The Bunker',
  tagline: 'Secret-base HQ',
  suits: 'Team offsites, board meetings, founder dinners and small workshops (8 to 30 people)',
  tier: 'standard',
  delegates: { min: 8, max: 30 },
  sky: { top: '#0e1012', mid: '#181b1e', bottom: '#24282b', fog: '#181b1e', fogNear: 30, fogFar: 80 },
  light: { sky: '#eef3e6', ground: '#4b4a40', intensity: 1.5, sun: '#fff1d8', sunIntensity: 0.9 },
  defaultZone: 'mess',
  rooms: [
    {
      id: 'briefing',
      label: 'Briefing room',
      kind: 'hall',
      rect: { minX: -8, maxX: 6, minZ: -12, maxZ: 0 },
      height: 5,
      floor: { type: 'carpet', a: '#3a3f3a', b: '#4a504a', tile: 3 },
      walls: { type: 'panel', base: '#55594f', stripe: '#7d806f' },
      sides: { minX: {}, maxX: {}, minZ: {} },
      stage: {
        rect: { minX: -6.5, maxX: 4.5, minZ: -12, maxZ: -9 },
        top: 0.5,
        steps: [-1],
        podium: { minX: 2, maxX: 3, minZ: -10.4, maxZ: -9.8 },
        screen: { width: 6, x: -1, bottom: 1.2 },
        apron: { minX: -8, maxX: 6, minZ: -12, maxZ: -7.6 },
        seats: { z0: -6, rows: 3, dz: 1.8, blocks: [[-6.5, -1.8], [-0.2, 4.5]], color: '#5d6b4a', back: '#47523a' },
        color: '#3d423b',
        ceiling: '#2b2e2b',
        idleText: 'Mission briefing in progress',
      },
    },
    {
      id: 'mess',
      label: 'The Mess',
      kind: 'networking',
      rect: { minX: -8, maxX: 14, minZ: 0, maxZ: 12 },
      height: 4,
      floor: { type: 'checker', a: '#5a5d58', b: '#62655f', tile: 3 },
      walls: { type: 'panel', base: '#6b6e66', stripe: '#8f8a6a' },
      sides: { minX: {}, maxX: {}, maxZ: {}, minZ: { center: true, doors: [[-3, 1]], height: 5, lintel: 3 } },
    },
    {
      id: 'radio',
      label: 'Radio Room',
      kind: 'breakout',
      rect: { minX: 8.5, maxX: 14, minZ: 0, maxZ: 6 },
      height: 3.6,
      floor: { type: 'none' },
      walls: { type: 'panel', base: '#5c6056', stripe: '#a0533f' },
      sides: { minX: { center: true, doors: [[2, 3.6]], lintel: 2.6 }, maxZ: { center: true } },
      breakout: { capacity: 6, board: 'maxX', rug: '#4e5247' },
      sign: { side: 'minX', text: 'Radio Room · private' },
    },
    {
      id: 'map',
      label: 'Map Room',
      kind: 'breakout',
      rect: { minX: 8.5, maxX: 14, minZ: 6, maxZ: 12 },
      height: 3.6,
      floor: { type: 'none' },
      walls: { type: 'panel', base: '#5c6056', stripe: '#a0533f' },
      sides: { minX: { center: true, doors: [[8.4, 10]], lintel: 2.6 } },
      breakout: { capacity: 6, board: 'maxX', rug: '#4e5247' },
      sign: { side: 'minX', text: 'Map Room · private' },
    },
  ],
  props: [
    // High tables in the Mess (also the discussion-group tables).
    { type: 'highTable', x: -5, z: 9.5 },
    { type: 'highTable', x: 0, z: 9.8 },
    { type: 'highTable', x: 5, z: 9.5 },
    { type: 'highTable', x: 5.5, z: 2.8, snack: false },
    // The long canteen table with benches.
    { type: 'box', rect: { minX: -6, maxX: 2, minZ: 4.6, maxZ: 5.9 }, top: 0.78, color: '#8a6a48' },
    { type: 'box', rect: { minX: -6, maxX: 2, minZ: 3.7, maxZ: 4.2 }, top: 0.45, color: '#6d5238' },
    { type: 'box', rect: { minX: -6, maxX: 2, minZ: 6.3, maxZ: 6.8 }, top: 0.45, color: '#6d5238' },
    // Filing cabinets along the back wall.
    { type: 'box', rect: { minX: -7.9, maxX: -7.1, minZ: 1, maxZ: 3.4 }, top: 1.5, color: '#6f7a6a' },
    { type: 'plaque', text: 'TOP SECRET', color: '#c8505f', x: -7.08, y: 1.2, z: 2.2, rotY: Math.PI / 2, w: 1.6, h: 0.4, font: '800 150px ui-monospace, monospace' },
    { type: 'redButton', x: 6.8, z: 11 },
    { type: 'kiosk', x: -7.2, z: 7.5, rotY: Math.PI / 2 },
    { type: 'plaque', text: 'BRIEFING ROOM', color: '#e8dcc0', x: -1, y: 3.6, z: 0.27, w: 5, h: 0.9 },
    { type: 'logo', text: 'MINGLE', color: '#c9b27a', x: 1.5, y: 2.8, z: 11.99, rotY: Math.PI, w: 6, h: 1.5 },
    { type: 'banner', role: 'sponsor', lines: ['NEED TO KNOW', 'BASIS ONLY'], bg: '#3f4a3a', fg: '#efe6d4', x: -7.99, y: 2.4, z: 9, rotY: Math.PI / 2, w: 4, h: 1 },
    // Map Room: the big world map. Radio Room: a radio desk.
    { type: 'worldMap', x: 11.25, y: 2, z: 11.99, rotY: Math.PI, w: 4.6 },
    { type: 'box', rect: { minX: 9, maxX: 10.2, minZ: 0.3, maxZ: 2.3 }, top: 0.9, color: '#4a4d45' },
    { type: 'box', rect: { minX: 9.1, maxX: 10, minZ: 0.6, maxZ: 1.8 }, top: 1.35, bottom: 0.9, color: '#2f342c' },
    { type: 'light', kind: 'point', color: '#ffd9a0', intensity: 8, distance: 12, x: -1, y: 3.4, z: 5.5 },
    { type: 'light', kind: 'point', color: '#ffd9a0', intensity: 5, distance: 9, x: 11, y: 3, z: 3 },
    { type: 'light', kind: 'point', color: '#a0ffd0', intensity: 4, distance: 9, x: 11, y: 3, z: 9 },
  ],
  groupTables: [[-5, 9.5], [0, 9.8], [5, 9.5], [5.5, 2.8]],
  spawn: { rect: { minX: -3, maxX: 3, minZ: 10.6, maxZ: 11.4 }, yaw: 0 },
  waypoints: [[-1, 2.3], [-7, 5], [6, 6.5], [11, 3.5], [11, 8.5], [-4, -3], [2, -4], [-1, -5]],
};
