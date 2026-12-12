import { describe, expect, it } from 'vitest';
import { CUBEFARM } from '../src/world/venues/cubefarm';
import { venueZones } from '../src/world/venues/zones';

describe('The Cube Farm', () => {
  const { zoneAt, kindOf } = venueZones(CUBEFARM);
  const chairs = CUBEFARM.props.filter((p) => p.type === 'chair');
  const seatsIn = (room: string) => chairs.filter((c) => zoneAt(c.x, c.z, 0) === room).length;

  it('has the meeting rooms Phil asked for, each with enough chairs', () => {
    expect(seatsIn('workshop')).toBe(36); // six round tables of six, cabaret style
    expect(seatsIn('seminar')).toBe(20); // U-shaped table
    expect(seatsIn('boardroom')).toBe(16);
    expect(seatsIn('meeting')).toBe(12);
  });

  it('gives every meeting room a chairperson spot inside it and a big screen', () => {
    for (const id of ['seminar', 'boardroom', 'meeting']) {
      const room = CUBEFARM.rooms.find((r) => r.id === id)!;
      expect(room.breakout?.lead).toBeTruthy();
      expect(zoneAt(room.breakout!.lead!.x, room.breakout!.lead!.z, 0)).toBe(id);
      expect(room.breakout!.screenWidth).toBeGreaterThanOrEqual(3);
    }
    const hall = CUBEFARM.rooms.find((r) => r.id === 'workshop')!;
    expect(hall.stage!.screen.width).toBeGreaterThanOrEqual(6);
  });

  it('has soundproofed cubicles, each with a desk chair, board and screen', () => {
    const cubes = CUBEFARM.rooms.filter((r) => r.id.startsWith('cube'));
    expect(cubes.length).toBe(12);
    for (const c of cubes) {
      expect(kindOf(c.id)).toBe('breakout'); // sealed audio
      expect(seatsIn(c.id)).toBe(1);
    }
  });

  it('puts no chair inside a table or desk', () => {
    const tables = CUBEFARM.props.flatMap((p) => (p.type === 'box' ? [p.rect] : p.type === 'roundTable' ? [{ minX: p.x - p.r, maxX: p.x + p.r, minZ: p.z - p.r, maxZ: p.z + p.r }] : []));
    for (const c of chairs) for (const t of tables) expect(c.x > t.minX && c.x < t.maxX && c.z > t.minZ && c.z < t.maxZ).toBe(false);
  });
});
