import type { PropDef, RoomDef, VenueDef } from './types';

/**
 * The Cube Farm: a regular office floor, for teams and workshops. Twelve
 * soundproofed cubicles (a desk, a chair, a whiteboard and a screen each), a
 * breakout area with a coffee bar and sofas, and four meeting rooms, each with
 * a big screen and a chairperson's spot: a 12-person meeting room, a 20-person
 * seminar room with a U-shaped table, a 16-person boardroom, and the workshop
 * room (the main hall) with six cabaret-style round tables of six. Windows all
 * round look out over a tidy science park.
 *
 *   z -18 +----------------+--------------+------------------+
 *         | Workshop (hall)| Seminar (U)  | Boardroom        |
 *         | [== SCREEN ==] |          [S] | [S] ==========   |
 *         |  o  o  o       |  U-table     |     table        |
 *         |  o  o  o       |              |                  |
 *   z -4  +------ glass ---+---- glass ---+------ glass -----+
 *         | Breakout area  | corridor                        |
 *         | coffee bar     | [c][c][c]      open floor       |
 *         |                | [c][c][c]   +--------- --------+
 *         | sofas          | [c][c][c]   | Meeting room [S] |
 *         |                | [c][c][c]   |     table        |
 *   z 19  +----------------+-------------+------------------+
 *        x -24            -6    (cubicles)  14               24
 */

const WINDOW = { type: 'window', frame: '#5b6470', sill: '#d9d6cf' } as const;
const GLASS = { type: 'glass' } as const;
const PARTITION = { type: 'plain', color: '#8e9aa9' } as const;
const CHAIR = '#34495e';
const MEETING_CHAIR = '#2f3b4c';

/** Yaw that faces a point (the camera's convention: yaw 0 looks towards -z). */
const facing = (x: number, z: number, tx: number, tz: number) => Math.atan2(-(tx - x), -(tz - z));

/** Cabaret style: six chairs round three-quarters of a round table, none with their back to the stage (at -z). */
function cabaretTable(x: number, z: number): PropDef[] {
  const out: PropDef[] = [{ type: 'roundTable', x, z, r: 0.8 }];
  for (const deg of [-125, -75, -25, 25, 75, 125]) {
    const a = (deg * Math.PI) / 180;
    const cx = x + Math.sin(a) * 1.2;
    const cz = z + Math.cos(a) * 1.2;
    // Angled a little towards the stage, so nobody cricks their neck.
    out.push({ type: 'chair', x: cx, z: cz, yaw: facing(cx, cz, x, z - 1.2), color: MEETING_CHAIR });
  }
  return out;
}

/** A row of chairs from (x0, z0), `step` apart along x or z, all facing `yaw`. */
function chairRow(n: number, x0: number, z0: number, step: number, alongX: boolean, yaw: number, color = MEETING_CHAIR): PropDef[] {
  return Array.from({ length: n }, (_, i) => ({ type: 'chair' as const, x: alongX ? x0 + i * step : x0, z: alongX ? z0 : z0 + i * step, yaw, color, office: true }));
}

// ---------------------------------------------------------------- cubicles

const CUBE = 3.2;
const CUBE_X = [-3, 0.2, 3.4];
/** Rows of cubicles: their z range, and whether the back wall (with the desk, board and screen) is at maxZ. */
const CUBE_ROWS: Array<{ z: number; backMax: boolean }> = [
  { z: 1, backMax: true },
  { z: 4.2, backMax: false },
  { z: 9.8, backMax: true },
  { z: 13, backMax: false },
];
const PARTITION_H = 1.5;

const cubicles: RoomDef[] = [];
const cubicleProps: PropDef[] = [];
let n = 0;
for (const row of CUBE_ROWS) {
  CUBE_X.forEach((x0, col) => {
    n++;
    const rect = { minX: x0, maxX: x0 + CUBE, minZ: row.z, maxZ: row.z + CUBE };
    const wall = { center: true, thick: 0.08, height: PARTITION_H, style: PARTITION };
    const door = { ...wall, doors: [[x0 + 0.95, x0 + 2.25]] as Array<[number, number]> };
    const sides: RoomDef['sides'] = { minX: wall };
    if (col === CUBE_X.length - 1) sides.maxX = wall;
    // The open front faces the aisle; back-to-back rows share one back wall, built by the front row.
    if (row.backMax) {
      sides.minZ = door;
      sides.maxZ = wall;
    } else sides.maxZ = door;
    cubicles.push({
      id: `cube${n}`,
      label: `Cubicle ${n}`,
      kind: 'breakout',
      rect,
      height: 2.6,
      floor: { type: 'none' },
      walls: PARTITION,
      sides,
      breakout: { capacity: 2, board: row.backMax ? 'maxZ' : 'minZ', table: false, boardWidth: 1.05, screenWidth: 1.2, panelBottom: 0.8, idleLabel: 'Cubicle' },
    });
    // A desk along the back wall and an office chair in front of it.
    const back = row.backMax ? rect.maxZ : rect.minZ;
    const s = row.backMax ? -1 : 1;
    cubicleProps.push(
      { type: 'box', rect: { minX: x0 + 0.15, maxX: x0 + CUBE - 0.15, minZ: Math.min(back + s * 0.05, back + s * 0.8), maxZ: Math.max(back + s * 0.05, back + s * 0.8) }, top: 0.74, color: '#d8cdb8' },
      { type: 'chair', x: x0 + CUBE / 2, z: back + s * 1.25, yaw: row.backMax ? Math.PI : 0, color: CHAIR, office: true },
    );
  });
}

// ----------------------------------------------------------------- the venue

export const CUBEFARM: VenueDef = {
  id: 'cubefarm',
  name: 'The Cube Farm',
  tagline: 'Office floor with meeting rooms',
  suits: 'Team days, workshops, hackathons and away-days that need real meeting rooms (6 to 100 people)',
  tier: 'premium',
  delegates: { min: 6, max: 100 },
  sky: { top: '#5f9fd6', mid: '#a6c9e6', bottom: '#e8eff2', fog: '#d3e3ec', fogNear: 80, fogFar: 200 },
  light: { sky: '#ffffff', ground: '#b4ab9c', intensity: 1.9, sun: '#fff4dc', sunIntensity: 1.2 },
  defaultZone: 'floor',
  rooms: [
    {
      id: 'workshop',
      label: 'Workshop room',
      kind: 'hall',
      rect: { minX: -24, maxX: -8, minZ: -18, maxZ: -4 },
      height: 6,
      floor: { type: 'carpet', a: '#4b5563', b: '#59626f', tile: 3 },
      walls: { type: 'plain', color: '#e8e4dc' },
      sides: {
        minX: { style: WINDOW },
        minZ: {},
        maxX: { center: true },
        maxZ: { center: true, style: GLASS, doors: [[-22.4, -20.6], [-12.6, -10.8]] },
      },
      sign: { side: 'maxZ', text: 'Workshop room' },
      stage: {
        rect: { minX: -21, maxX: -11, minZ: -18, maxZ: -15.6 },
        top: 0.3,
        steps: [-16],
        podium: { minX: -13.6, maxX: -12.6, minZ: -16.6, maxZ: -16 },
        screen: { width: 8, x: -16, bottom: 1.1 },
        apron: { minX: -24, maxX: -8, minZ: -18, maxZ: -14.4 },
        color: '#5b6470',
        ceiling: '#e6e3dc',
        idleText: 'Workshop in progress',
      },
    },
    {
      id: 'seminar',
      label: 'Seminar room',
      kind: 'breakout',
      rect: { minX: -8, maxX: 6, minZ: -18, maxZ: -4 },
      height: 3.6,
      floor: { type: 'carpet', a: '#55606b', b: '#626d78', tile: 3 },
      walls: { type: 'plain', color: '#e8e4dc' },
      sides: { minZ: { style: WINDOW }, maxX: { center: true }, maxZ: { center: true, style: GLASS, doors: [[2.6, 4.4]] } },
      sign: { side: 'maxZ', text: 'Seminar room · 20' },
      breakout: { capacity: 20, board: 'maxX', table: false, boardWidth: 2.2, screenWidth: 3.6, panelBottom: 0.95, lead: { x: 4.4, z: -11, yaw: Math.PI / 2 } },
    },
    {
      id: 'boardroom',
      label: 'Boardroom',
      kind: 'breakout',
      rect: { minX: 6, maxX: 24, minZ: -18, maxZ: -4 },
      height: 3.6,
      floor: { type: 'carpet', a: '#3f4a5a', b: '#4a5567', tile: 3 },
      walls: { type: 'plain', color: '#e8e4dc' },
      sides: { minZ: { style: WINDOW }, maxX: { style: WINDOW }, maxZ: { center: true, style: GLASS, doors: [[19.6, 21.4]] } },
      sign: { side: 'maxZ', text: 'Boardroom · 16' },
      breakout: { capacity: 16, board: 'minX', table: false, boardWidth: 2.2, screenWidth: 3.6, panelBottom: 0.95, lead: { x: 7.7, z: -11, yaw: -Math.PI / 2 } },
    },
    {
      id: 'meeting',
      label: 'Meeting room',
      kind: 'breakout',
      rect: { minX: 14, maxX: 24, minZ: 9, maxZ: 19 },
      height: 3.4,
      floor: { type: 'carpet', a: '#4d5a52', b: '#58665d', tile: 3 },
      walls: { type: 'plain', color: '#e8e4dc' },
      sides: { minX: { center: true }, minZ: { center: true, style: GLASS, doors: [[20.2, 22]] } },
      sign: { side: 'minZ', text: 'Meeting room · 12' },
      breakout: { capacity: 12, board: 'minX', table: false, boardWidth: 2, screenWidth: 3.2, panelBottom: 0.95, lead: { x: 15.5, z: 14, yaw: -Math.PI / 2 } },
    },
    {
      id: 'cafe',
      label: 'Breakout area',
      kind: 'networking',
      rect: { minX: -24, maxX: -6, minZ: -4, maxZ: 19 },
      height: 3.4,
      floor: { type: 'boards', a: '#c9a87c', b: '#bf9d70', tile: 3 },
      walls: WINDOW,
      sides: { minX: {}, maxZ: {} },
    },
    {
      id: 'floor',
      label: 'Open-plan floor',
      kind: 'networking',
      rect: { minX: -6, maxX: 24, minZ: -4, maxZ: 19 },
      height: 3.4,
      floor: { type: 'carpet', a: '#6b7684', b: '#76818f', tile: 3 },
      walls: WINDOW,
      sides: { maxX: {}, maxZ: {} },
    },
    ...cubicles,
  ],
  props: [
    { type: 'sciencePark', around: { minX: -24, maxX: 24, minZ: -18, maxZ: 19 } },
    { type: 'ceiling', rect: { minX: -24, maxX: 24, minZ: -4, maxZ: 19 }, y: 3.4 },
    { type: 'ceiling', rect: { minX: -8, maxX: 24, minZ: -18, maxZ: -4 }, y: 3.6 },

    // Workshop room: six round tables, cabaret style.
    ...[-20.3, -16, -11.7].flatMap((x) => [-11.3, -7].flatMap((z) => cabaretTable(x, z))),

    // Seminar room: a U-shaped table open towards the screen, chairs round the outside.
    { type: 'box', rect: { minX: -6.2, maxX: 2.2, minZ: -14.2, maxZ: -13.4 }, top: 0.74, color: '#cdbfa6' },
    { type: 'box', rect: { minX: -6.2, maxX: 2.2, minZ: -8.6, maxZ: -7.8 }, top: 0.74, color: '#cdbfa6' },
    { type: 'box', rect: { minX: -6.2, maxX: -5.4, minZ: -13.4, maxZ: -8.6 }, top: 0.74, color: '#cdbfa6' },
    ...chairRow(7, -5.3, -14.8, 1.15, true, Math.PI),
    ...chairRow(7, -5.3, -7.2, 1.15, true, 0),
    ...chairRow(6, -6.8, -13.2, 0.88, false, -Math.PI / 2),

    // Boardroom: one long table, seven a side and two at the far end.
    { type: 'box', rect: { minX: 9.4, maxX: 19.4, minZ: -12, maxZ: -10 }, top: 0.74, color: '#6d4c36' },
    ...chairRow(7, 10.2, -12.6, 1.3, true, Math.PI, '#1f2733'),
    ...chairRow(7, 10.2, -9.4, 1.3, true, 0, '#1f2733'),
    ...chairRow(2, 20, -11.5, 1, false, Math.PI / 2, '#1f2733'),

    // Meeting room: five a side and two at the end.
    { type: 'box', rect: { minX: 17, maxX: 22.6, minZ: 13.3, maxZ: 14.7 }, top: 0.74, color: '#cdbfa6' },
    ...chairRow(5, 17.6, 12.75, 1.1, true, Math.PI),
    ...chairRow(5, 17.6, 15.25, 1.1, true, 0),
    ...chairRow(2, 23.15, 13.6, 0.8, false, Math.PI / 2),

    // Cubicles.
    ...cubicleProps,

    // Breakout area: the coffee bar along the window, sofas round coffee tables.
    { type: 'bar', rect: { minX: -21.4, maxX: -20.6, minZ: 3, maxZ: 10 }, top: 1.05, sign: { text: 'COFFEE BAR', x: -21, y: 2.75, z: 6.5, rotY: Math.PI / 2, w: 4 } },
    { type: 'box', rect: { minX: -23.7, maxX: -23.05, minZ: 2.6, maxZ: 10.4 }, top: 0.92, color: '#6b5444' },
    { type: 'espresso', x: -23.35, y: 0.92, z: 4.6, rotY: Math.PI / 2 },
    { type: 'espresso', x: -23.35, y: 0.92, z: 8.2, rotY: Math.PI / 2 },
    { type: 'couch', rect: { minX: -22.5, maxX: -18.5, minZ: 17.4, maxZ: 18.4 }, back: 'maxZ', color: '#c77d5a' },
    { type: 'couch', rect: { minX: -22.5, maxX: -18.5, minZ: 13.1, maxZ: 14.1 }, back: 'minZ', color: '#c77d5a' },
    { type: 'coffeeTable', rect: { minX: -21.6, maxX: -19.4, minZ: 15.1, maxZ: 16.3 } },
    { type: 'couch', rect: { minX: -15.5, maxX: -11.5, minZ: 17.4, maxZ: 18.4 }, back: 'maxZ', color: '#5b7f95' },
    { type: 'couch', rect: { minX: -17.1, maxX: -16.1, minZ: 13.4, maxZ: 16.8 }, back: 'minX', color: '#5b7f95' },
    { type: 'coffeeTable', rect: { minX: -15, maxX: -12.6, minZ: 14.6, maxZ: 16 } },
    { type: 'couch', rect: { minX: -10.5, maxX: -7, minZ: 17.4, maxZ: 18.4 }, back: 'maxZ', color: '#8aa37b' },
    { type: 'coffeeTable', rect: { minX: -9.9, maxX: -7.6, minZ: 15.4, maxZ: 16.6 } },
    { type: 'highTable', x: -15, z: 3.5 },
    { type: 'highTable', x: -10.5, z: 7 },
    { type: 'highTable', x: -15.5, z: 9.5 },
    { type: 'highTable', x: -9.5, z: 1 },

    // The open floor beside the cubicles.
    { type: 'highTable', x: 11, z: -1.5, snack: false },
    { type: 'highTable', x: 16.5, z: 1.5, snack: false },
    { type: 'highTable', x: 11, z: 5, snack: false },
    { type: 'couch', rect: { minX: 17, maxX: 21, minZ: 6.6, maxZ: 7.6 }, back: 'maxZ', color: '#8aa37b' },
    { type: 'coffeeTable', rect: { minX: 18, maxX: 20, minZ: 4.6, maxZ: 5.6 } },
    { type: 'kiosk', x: 23, z: -2.4, rotY: -Math.PI / 2 },
    // A printer that has never once worked.
    { type: 'box', rect: { minX: 9.4, maxX: 10.4, minZ: 17.6, maxZ: 18.5 }, top: 1, color: '#c9ccd2' },
    { type: 'plaque', text: 'OUT OF ORDER', color: '#c8505f', x: 9.9, y: 1.2, z: 17.58, rotY: Math.PI, w: 0.9, h: 0.22 },

    { type: 'plant', x: -7, z: 17.6, size: 1.2 },
    { type: 'plant', x: -23, z: 0, size: 1.1 },
    { type: 'plant', x: 7.8, z: -3, size: 1.1 },
    { type: 'plant', x: 23, z: 8, size: 1.2 },
    { type: 'plant', x: 12.6, z: 17.8 },
    { type: 'plant', x: -22.8, z: -15.5, size: 1.1 },
    { type: 'plant', x: 23, z: -17, size: 1.1 },

    { type: 'logo', text: 'MINGLE', color: '#3f5a75', x: 13.73, y: 2.4, z: 14, rotY: -Math.PI / 2, w: 4.4, h: 1.1 },
    { type: 'banner', role: 'sponsor', lines: ['THINK OUTSIDE', 'THE CUBE'], bg: '#3f5a75', fg: '#ffffff', x: -6.6, y: 2.4, z: -3.9, w: 3, h: 0.9 },
    { type: 'light', kind: 'point', color: '#fff6e6', intensity: 10, distance: 22, x: -15, y: 3.1, z: 8 },
    { type: 'light', kind: 'point', color: '#fff6e6', intensity: 10, distance: 22, x: 8, y: 3.1, z: 8 },
    { type: 'light', kind: 'point', color: '#fff6e6', intensity: 8, distance: 18, x: 15, y: 3.3, z: -11 },
    { type: 'light', kind: 'point', color: '#fff6e6', intensity: 8, distance: 18, x: -1, y: 3.3, z: -11 },
  ],
  groupTables: [[-15, 3.5], [-10.5, 7], [-15.5, 9.5], [-9.5, 1], [11, -1.5], [16.5, 1.5], [11, 5]],
  spawn: { rect: { minX: -16, maxX: -11, minZ: 5.5, maxZ: 6.5 }, yaw: Math.PI / 2 },
  waypoints: [[-19, 6.5], [-13, 12], [-20, 15.5], [0, -2], [8, 8.6], [10, 12], [17, 3.5], [-16, -9], [-1, -11], [14, -7], [19, 11]],
};
